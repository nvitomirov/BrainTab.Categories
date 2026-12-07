namespace BrainTab.Scattegories.Application.Exceptions;

public sealed class GameStartConflictException(Guid roomId)
    : InvalidOperationException($"Room '{roomId}' changed before the game could start.")
{
}
