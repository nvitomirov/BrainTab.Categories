using System.Text.Json;
using System.Text.Json.Serialization;

namespace BrainTab.Categories.Api.Contracts;

[JsonConverter(typeof(GamePhaseConverter))]
public enum GamePhase
{
    Lobby,
    Answering,
    Reviewing,
    Results,
    Finished,
    Preview
}

public sealed class GamePhaseConverter() : JsonStringEnumConverter<GamePhase>(
    JsonNamingPolicy.CamelCase, allowIntegerValues: false);
