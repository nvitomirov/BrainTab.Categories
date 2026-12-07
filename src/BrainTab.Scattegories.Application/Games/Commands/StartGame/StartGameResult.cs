using BrainTab.Scattegories.Domain.Rooms.Events;
using BrainTab.Scattegories.Domain.Rounds;

namespace BrainTab.Scattegories.Application.Games.Commands.StartGame;

public sealed record StartGameResult(Round FirstRound, GameStarted Event);
