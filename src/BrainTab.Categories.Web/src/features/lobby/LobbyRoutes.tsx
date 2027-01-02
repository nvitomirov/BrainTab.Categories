import { normalizeRoomCode } from '../../shared/roomCode';
import { RoomActionsContext } from '../../components/RoomActions';
import { GameLayout, PlayerContext } from '../../components/GameLayout';
import { discardDraft } from '../round/draftStorage';
import { LifecycleControls } from './LifecycleControls';
import { LiveResults } from '../../screens/LiveResults';
import { GameStandings } from '../../screens/GameStandings';
import { t } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/http';
import { ActiveGame } from './ActiveGame';
import { LetterPreview } from './LetterPreview';
import { mergeRoomSnapshot } from './mergeRoomSnapshot';
import { startRound, prepareCreateRoom, getGameLanguages, getRoom, prepareJoinRoom,
  isTransientRoomError, isUncertainRoomCommand, type Room } from '../../api/rooms';
import { CreateRoomScreen } from '../../screens/CreateRoomScreen';
import { JoinRoomScreen } from '../../screens/JoinRoomScreen';
import { WaitingRoomScreen } from '../../screens/WaitingRoomScreen';
import { useLiveRoom } from '../../realtime/useLiveRoom';
import { remainingMs } from '../../shared/serverClock';
import { AVATAR_OPTIONS } from '../../constants/assets';

type SessionProps = { expire: () => void };

function roomError(error: Error | null) {
  if (!error) return null;
  if (!(error instanceof ApiError)) return t('errors:UNKNOWN');
  if (error.code === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined)
    return t('errors:RATE_LIMITED_RETRY', { seconds: error.retryAfterSeconds });
  switch (error.status) {
    case 400: return t(`errors:${error.code === 'UNKNOWN' ? 'ROOM_INVALID' : error.code}`);
    case 403: return t('errors:NOT_MEMBER');
    case 404: return t('errors:ROOM_NOT_FOUND');
    default: return t(`errors:${error.code}`);
  }
}

function useExpiry(error: Error | null, expire: () => void) {
  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) expire();
  }, [error, expire]);
}

type RecoveryProps = SessionProps & { wake: EventTarget; checking: boolean };

export function LobbyRoutes({ expire, wake, checking }: RecoveryProps) {
  // Let the HTTP client enforce deadlines instead of queuing work until reconnect.
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { networkMode: 'always' }, mutations: { networkMode: 'always' } },
  }));
  const { pathname } = useLocation();
  return <QueryClientProvider client={client}>
    <Routes>
      <Route path="/create" element={<RoomForm checking={checking} key={pathname} create expire={expire} />} />
      <Route path="/join/:code?" element={<RoomForm checking={checking} key={pathname} expire={expire} />} />
      <Route path="/room/:code" element={<Lobby key={pathname} expire={expire} wake={wake} checking={checking} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </QueryClientProvider>;
}

type RoomCommand = () => Promise<Room>;

function useRoomCommand(checking: boolean) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const inFlight = useRef(false);
  const requestedJoin = useRef<string | null>(null);
  const retryUntil = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryBlocked, setRetryBlocked] = useState(false);
  useEffect(() => () => {
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
  }, []);
  const command = useMutation({
    mutationFn: (run: RoomCommand) => run(),
    retry: false,
    // Release the lock even if the form stops observing this mutation.
    onSettled: () => { inFlight.current = false; },
  });
  const uncertain = useRef<{ key: string; run: RoomCommand } | null>(null);

  function blockRetries(seconds: number) {
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    const delay = Math.max(0, seconds * 1000);
    retryUntil.current = Date.now() + delay;
    setRetryBlocked(delay > 0);
    retryTimer.current = delay > 0 ? setTimeout(() => {
      retryUntil.current = 0;
      retryTimer.current = null;
      setRetryBlocked(false);
    }, delay) : null;
  }

  function submit(key: string, prepare: () => RoomCommand, joinCode: string | null = null) {
    // Two submit events can arrive before the pending state disables the form.
    if (checking || retryUntil.current > Date.now() || inFlight.current || command.isPending) return;
    requestedJoin.current = joinCode;
    const retry = uncertain.current?.key === key ? uncertain.current : null;
    const attempt = retry ?? { key, run: prepare() };
    uncertain.current = null;
    inFlight.current = true;
    command.mutate(attempt.run, {
      onError: error => {
        inFlight.current = false;
        if (error instanceof ApiError && error.code === 'RATE_LIMITED' &&
            error.retryAfterSeconds !== undefined) blockRetries(error.retryAfterSeconds);
        if (isUncertainRoomCommand(error)) uncertain.current = attempt;
      },
      onSuccess: room => {
        const queryKey = ['room', room.roomCode];
        // A replay can return the original receipt. Let Lobby read the current room instead.
        if (retry) client.removeQueries({ queryKey, exact: true });
        else client.setQueryData(queryKey, room);
        navigate('/room/' + room.roomCode);
      },
    });
  }

  return {
    command,
    requestedJoin,
    retryBlocked,
    clearError: () => {
      if (!inFlight.current) command.reset();
    },
    onCreateRoom: (...args: Parameters<typeof prepareCreateRoom>) =>
      submit(JSON.stringify(args), () => prepareCreateRoom(...args)),
    onJoinRoom: (code: string) => submit(code, () => prepareJoinRoom(code), code),
  };
}

function returnInvite(state: unknown): string | null {
  // Navigation state is not a trusted URL; accept a room code only.
  if (typeof state !== 'object' || state === null || !('returnToInvite' in state) ||
      typeof state.returnToInvite !== 'string') return null;
  const code = normalizeRoomCode(state.returnToInvite);
  return code ? '/join/' + code : null;
}

function RoomForm({ expire, create, checking }: SessionProps & { create?: boolean; checking: boolean }) {
  const { code } = useParams();
  const navigate = useNavigate();
  const { command, requestedJoin, retryBlocked, clearError, onCreateRoom, onJoinRoom } = useRoomCommand(checking);
  const returnRoom = command.error instanceof ApiError && command.error.code === 'ACTIVE_ROOM_MEMBERSHIP'
    ? command.error.currentRoomCode : undefined;
  const catalog = useQuery({
    queryKey: ['game-languages'], queryFn: ({ signal }) => getGameLanguages(signal),
    enabled: !!create, retry: false, staleTime: Infinity, gcTime: 0,
  });
  useExpiry(command.error, expire);
  useExpiry(catalog.error, expire);
  const common = { onBack: () => navigate('/'), serverError: roomError(command.error),
    onResumeRoom: returnRoom ? () => {
      navigate('/room/' + returnRoom, { state: { returnToInvite: requestedJoin.current } });
    } : undefined,
  };
  if (create && !catalog.data) {
    return <main className="game-sheet lined-paper mx-auto max-w-md p-6 space-y-4">
      <button type="button" className="underline" onClick={common.onBack}>{t('common:home')}</button>
      {catalog.isError ? <>
        <p role="alert">{t('lobby:catalogError')}</p>
        <button type="button" className="game-action bg-primary text-on-primary" onClick={() => void catalog.refetch()}>
          {t('lobby:catalogRetry')}
        </button>
      </> : <p role="status">{t('lobby:catalogLoading')}</p>}
    </main>;
  }
  return <fieldset disabled={checking || command.isPending || retryBlocked} className="min-w-0 border-0 p-0 m-0">
    {command.isPending && <p role="status" className="game-message">{t('lobby:connecting')}</p>}
    {create && catalog.data ? <CreateRoomScreen {...common} languages={catalog.data} onCreateRoom={onCreateRoom} />
      : <JoinRoomScreen {...common} initialCode={code} onGoCreate={() => navigate('/create')}
          onJoinRoom={onJoinRoom} onClearError={clearError} />}
  </fieldset>;
}

type EndReason = 'unavailable' | 'missing' | 'replaced';

function Lobby(props: RecoveryProps) {
  const navigate = useNavigate();
  const invite = returnInvite(useLocation().state);
  const [ended, setEnded] = useState<EndReason | null>(null);
  // Unmount the room query and subscription together, including any in-flight reads.
  if (!ended) return <RoomSession {...props} onEnd={setEnded} />;
  if (ended === 'replaced') return <main className="lined-paper mx-auto max-w-md p-6">
    <p>{t('lobby:otherTab')}</p>
    <button className="underline" onClick={() => window.location.reload()}>{t('lobby:resumeHere')}</button>
  </main>;
  return <main className="lined-paper mx-auto mt-8 max-w-md rounded-lg border border-outline-variant p-6 text-center shadow-lg">
    <div role="alert">
      <h1 className="font-headline text-headline-md">
        {ended === 'missing' ? t('errors:ROOM_NOT_FOUND') : t('lobby:unavailable')}
      </h1>
      {ended === 'unavailable' && <p className="mt-4">{t('lobby:returnWindow')}</p>}
    </div>
    <button className="game-action mt-6 bg-primary text-on-primary" onClick={() => navigate(invite ?? '/', { replace: true })}>
      {invite ? t('lobby:returnToInvite') : t('common:home')}
    </button>
  </main>;
}

function RoomSession({ expire, wake, checking, onEnd }: RecoveryProps & { onEnd: (reason: EndReason) => void }) {
  const routeCode = useParams().code!;
  const code = normalizeRoomCode(routeCode) ?? routeCode;
  const navigate = useNavigate();
  const invite = returnInvite(useLocation().state);
  const client = useQueryClient();
  const startId = useRef<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const verificationPending = useRef(false);
  const start = useMutation({
    mutationFn: () => startRound(code, startId.current ??= crypto.randomUUID()),
    onSuccess: room => client.setQueryData(['room', code], room),
    onError: error => refresh(error),
    retry: false,
  });
  useExpiry(start.error, expire);
  const query = useQuery({
    queryKey: ['room', code],
    queryFn: ({ signal }) => getRoom(code, signal),
    staleTime: 1000,
    refetchInterval: query => {
      const data = query.state.data as Room | undefined;
      if (data?.phase === 'results') return data.round?.results ? 10000 : 2000;
      const deadline = data?.phase === 'reviewing' ? data.round?.review?.endsAt
        : (data?.phase === 'answering' || data?.phase === 'preview') ? data.round?.endsAt : null;
      if (!deadline) return false;
      return Math.max(2000, remainingMs(Date.parse(deadline), data?.clock?.offsetMs) + 500);
    },
    structuralSharing: (previous, incoming) => {
      const old = previous as Room | undefined;
      const next = incoming as Room;
      if (!old || old.roomId !== next.roomId || old.currentPlayerId !== next.currentPlayerId) return next;
      if (old.stateVersion > next.stateVersion) return old;
      // Prefer the personalized GET over a delayed start receipt for the same version.
      const delayedStart = old.stateVersion === next.stateVersion &&
        old.readStartedAt !== undefined && next.readStartedAt === undefined;
      const snapshot = delayedStart ? old : mergeRoomSnapshot(old, next);
      const other = delayedStart ? next : old;
      // Compare header arrival times independently. Keep the preferred snapshot's clock on ties.
      if (!other.clock || (snapshot.clock && snapshot.clock.measuredAt >= other.clock.measuredAt)) return snapshot;
      return { ...snapshot, clock: other.clock };
    },
    retry: false,
  });
  useExpiry(query.error, expire);
  const { refetch } = query;
  // Commit the lock before reading so even an immediate response reconciles pending writes.
  useEffect(() => {
    if (!verifying) return;
    let current = true;
    async function verify() {
      do {
        verificationPending.current = false;
        await refetch();
        if (!current) return;
        // A write that timed out during this read may be missing from its snapshot.
      } while (verificationPending.current);
      setVerifying(false);
    }
    void verify();
    return () => { current = false; };
  }, [verifying, refetch]);

  const verifyRoom = useCallback(() => {
    verificationPending.current = true;
    setVerifying(true);
  }, []);

  const refresh = useCallback((reason?: unknown) => {
    if (reason instanceof ApiError && reason.code === 'TIMEOUT') verifyRoom();
    else void refetch();
  }, [refetch, verifyRoom]);
  const [action, choose] = useState<'leave' | 'finish' | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!action) {
      returnFocus.current?.focus();
      returnFocus.current = null;
    }
  }, [action]);
  const httpStatus = query.error instanceof ApiError ? query.error.status : undefined;
  const denied = httpStatus === 403 || httpStatus === 404;
  const room = denied ? undefined : query.data;
  const connection = useLiveRoom(room, wake);
  const status = (checking || verifying) && (connection === 'online' || connection === 'refreshing') ? 'synchronizing' : connection;
  const ended = status === 'replaced' || status === 'unavailable' ? status
    : httpStatus === 404 ? 'missing' : httpStatus === 403 ? 'unavailable' : null;
  useEffect(() => {
    if (ended || (room && room.phase !== 'answering')) discardDraft();
    if (ended) onEnd(ended);
  }, [ended, onEnd, room?.phase]);
  const recovering = status !== 'online' || query.isError;
  const invalidResponse = query.error instanceof ApiError && query.error.code === 'INVALID_RESPONSE';
  // A failed retry can replace INVALID_RESPONSE with a network error while the same stale data remains.
  const [awaitingValidRoom, setAwaitingValidRoom] = useState(false);
  useEffect(() => {
    if (invalidResponse || query.isSuccess) setAwaitingValidRoom(invalidResponse);
  }, [invalidResponse, query.isSuccess]);
  const invalidSnapshot = invalidResponse || (awaitingValidRoom && query.isError);
  const home = () => navigate(invite ?? '/');
  if (ended) return null;
  if (query.isPending) return <p role="status" className="game-message">{t('lobby:loading')}</p>;
  if (!room) return <main role="alert" className="game-message">{roomError(query.error)}
    {(invalidSnapshot || isTransientRoomError(query.error)) &&
      <button onClick={() => void query.refetch()}>{t('common:retry')}</button>}
    <button onClick={home}>{t('common:home')}</button></main>;
  const leave = () => choose('leave');
  const canFinish = room.hostPlayerId === room.currentPlayerId && ['preview', 'answering', 'reviewing', 'results'].includes(room.phase);
  function requestAction(kind: 'leave' | 'finish', trigger: HTMLButtonElement) {
    returnFocus.current = trigger;
    choose(kind);
  }
  return <>
    {query.isError && room.phase !== 'lobby' && <p role="alert" className="game-message text-error">
      {roomError(query.error)} <button disabled={query.isFetching} onClick={() => void refetch()}>{t('common:retry')}</button>
    </p>}
    {status !== 'online' && <p role="status" className="game-message">
      {t(status === 'synchronizing' || status === 'refreshing' ? 'lobby:synchronizing'
        : status === 'connecting' ? 'lobby:connecting' : 'lobby:offline')}
    </p>}
    <LifecycleControls expire={expire} room={room} action={action} choose={choose} recovering={recovering} home={() => {
      discardDraft();
      client.removeQueries({ queryKey: ['room', code] });
      home();
    }} refresh={refresh} />
    <PlayerContext value={room.members.find(member => member.playerId === room.currentPlayerId) ?? null}>
      <RoomActionsContext value={{
        leave: trigger => requestAction('leave', trigger),
        finish: canFinish ? trigger => requestAction('finish', trigger) : undefined,
      }}>
        <div inert={!!action}>{renderRoom(room)}</div>
      </RoomActionsContext>
    </PlayerContext>
  </>;

  function renderRoom(room: Room) {
  if (room.phase === 'finished') return <GameLayout><h1 className="font-headline text-headline-md">{t('lobby:finished')}</h1>
    {room.standings && <GameStandings standings={room.standings} playerId={room.currentPlayerId} members={room.members} />}
  </GameLayout>;
  if (room.phase === 'preview' && room.round) return <LetterPreview key={room.round.roundId} room={room}
    round={room.round} offline={recovering} refresh={refresh} expire={expire} />;
  if (room.phase === 'reviewing' && room.round?.waitingForNext)
    return <GameLayout><p>{t('lobby:waitNext')}</p></GameLayout>;
  if (room?.phase === 'results' && room.round?.results)
    return <LiveResults key={room.round.roundId} offline={recovering}
      refresh={refresh} expire={expire} room={room} round={room.round} results={room.round.results} home={leave} />;
  if (room?.phase === 'results') return <GameLayout><main>
    <h1 className="font-headline text-headline-lg">{t('review:complete')}</h1>
    <button className="underline mt-4" onClick={leave}>{t('review:home')}</button>
  </main></GameLayout>;
  if (room?.round && (room.phase === 'answering' || room.phase === 'reviewing')) {
    return <ActiveGame key={JSON.stringify([room.roomId, room.round.roundId, room.currentPlayerId])} room={room} round={room.round}
      refresh={room.phase === 'reviewing' ? verifyRoom : refresh} expire={expire} offline={recovering} invalidSnapshot={invalidSnapshot}
      refreshing={status === 'refreshing' && !query.isError} />;
  }
  if (!room || query.isError || room.phase !== 'lobby') {
    return <GameLayout><main>
      <p role="alert">{roomError(query.error) ?? t('lobby:started')}</p>
      {query.isError && <button onClick={() => void query.refetch()}>{t('common:retry')}</button>}
      <button onClick={home}>{t('common:home')}</button>
    </main></GameLayout>;
  }
  return <>
    {start.error && <p role="alert">{roomError(start.error)}</p>}
    <WaitingRoomScreen onStartRound={!recovering && room.members.filter(m => m.isActive).length >= 2 && !start.isPending ? () => start.mutate() : undefined}
      playerId={room.currentPlayerId} onLeave={leave} room={{
      code: room.roomCode, invitationPath: room.invitationPath, hostId: room.hostPlayerId,
      maxSeats: room.configuration.playerCapacity, roundDurationSec: room.configuration.roundDurationSeconds,
      categories: room.configuration.columns, gameLanguage: room.configuration.gameLanguage,
      alphabet: room.configuration.alphabet,
      players: room.members.filter(m => m.isActive).map(member => ({
        id: member.playerId, nickname: member.nickname, connected: member.status === 'connected',
        avatar: AVATAR_OPTIONS.find(a => a.id === member.avatar)?.id ?? 'koala',
      })),
    }} />
  </>;
  }
}
