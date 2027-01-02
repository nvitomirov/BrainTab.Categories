using System.Data.Common;
using System.Text.RegularExpressions;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Commands;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using NUnit.Framework;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed partial class AnonymousSessionTests
{
    [Test]
    public async Task SaveAnswer_LockedMembershipReadIncludesFreshVersionWithoutExtraRoundtrip()
    {
        using var app = CreateApp(new TestClock(StartedAt));
        using var anonymous = CreateClient(app);
        using var host = CreateClient(app, (await CreateProfileAsync(anonymous, "Host")).Token);
        var (participantId, token) = await CreateProfileAsync(anonymous, "Guest");
        using var guest = CreateClient(app, token);
        var game = await StartForAnswersAsync(host, guest);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = timeout.Token;

        // Hold the real room row in a separate transaction and update its version.
        // The save must read that committed version only after obtaining its own lock.
        await using var blocker = new CategoriesDbContext(_options);
        await using var tx = await blocker.Database.BeginTransactionAsync(ct);
        var original = await blocker.Database.SqlQuery<int>(
            $"SELECT version AS \"Value\" FROM rooms WHERE code = {game.Code}").SingleAsync(ct);
        await blocker.Database.ExecuteSqlAsync(
            $"UPDATE rooms SET version = version + 1 WHERE code = {game.Code}", ct);

        var capture = new RoomLockCommands();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>(_options).AddInterceptors(capture).Options;
        await using var database = new CategoriesDbContext(options);
        var store = new SaveAnswerStore(database, new CommandExecutor(database));
        var command = new SaveAnswerCommand(participantId, game.Code, game.RoundId, "city", "Niš", Guid.NewGuid());
        var saving = store.SaveAsync(command, (round, memberId, version) =>
        {
            round.SaveAnswer(memberId, new RoundAnswer(command.ColumnId, command.Answer), StartedAt);
            return new SavedAnswerResult(command.CommandId, command.RoomCode, command.RoundId, command.ColumnId,
                memberId, command.Answer, StartedAt, version);
        }, ct);

        try
        {
            await capture.RoomLockStarted.Task.WaitAsync(ct);
            Assert.That(saving.IsCompleted, Is.False, "the command must wait for the existing room lock");
        }
        finally
        {
            await tx.CommitAsync(ct);
        }

        var result = await saving;
        Assert.That(result.PlayerId, Is.EqualTo(game.GuestId));
        Assert.That(result.StateVersion, Is.EqualTo(original + 1));

        // A later public-state change must not rewrite a replayed command receipt.
        await blocker.Database.ExecuteSqlAsync(
            $"UPDATE rooms SET version = version + 1 WHERE code = {game.Code}", ct);
        await using var replayDatabase = new CategoriesDbContext(_options);
        var replay = await new SaveAnswerStore(replayDatabase, new CommandExecutor(replayDatabase)).SaveAsync(
            command, (_, _, _) => throw new InvalidOperationException("A replay must not edit the round again."), ct);
        Assert.That(replay, Is.EqualTo(result));
        var saved = await new RoundStore(_options).LoadAsync(game.RoundId, ct);
        Assert.That(saved!.GetSubmission(game.GuestId).Answers.Single().Text, Is.EqualTo(command.Answer));

        var commands = capture.Commands;
        var roomLock = commands.FindIndex(x => RoomLockCommands.IsLock(x, "rooms"));
        var roundLock = commands.FindIndex(x => RoomLockCommands.IsLock(x, "rounds"));
        Assert.That(roomLock, Is.GreaterThanOrEqualTo(0), "room row lock must remain");
        Assert.That(roundLock, Is.EqualTo(roomLock + 2), "membership and round existence are read between the locks");
        // SQL shape only; do not print command text or parameter values in failure messages.
        Assert.Multiple(() =>
        {
            Assert.That(commands[roomLock + 1].Contains("version", StringComparison.OrdinalIgnoreCase),
                Is.True, "membership projection must also read the version");
            Assert.That(commands.Count(x => RoomLockCommands.IsStandaloneVersionRead(x)),
                Is.Zero, "no separate room-version query while holding both row locks");
        });
    }

    private sealed class RoomLockCommands : DbCommandInterceptor
    {
        public List<string> Commands { get; } = [];
        public TaskCompletionSource<bool> RoomLockStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public static bool IsLock(string sql, string table)
            => Regex.IsMatch(sql, $@"\bFROM\s+{table}\b[\s\S]*?\bFOR\s+UPDATE\b", RegexOptions.IgnoreCase);

        public static bool IsStandaloneVersionRead(string sql)
            => Regex.IsMatch(sql, @"^\s*SELECT\s+(?:[a-z0-9_]+\.)?""?version""?\s+FROM\s+rooms\b", RegexOptions.IgnoreCase);

        private void Observe(DbCommand command)
        {
            Commands.Add(command.CommandText);
            if (IsLock(command.CommandText, "rooms"))
                RoomLockStarted.TrySetResult(true);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Observe(command);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Observe(command);
            return base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
