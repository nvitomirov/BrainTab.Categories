using BrainTab.Categories.Domain.Rooms.Events;
using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Games.Commands.StartGame;

public sealed record StartGameResult(Round FirstRound, GameStarted Event);
