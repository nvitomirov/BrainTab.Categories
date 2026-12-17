namespace BrainTab.Categories.Infrastructure.Persistence;

internal sealed class PollingBackoff(TimeProvider clock)
{
    private long _idleSince = clock.GetTimestamp();
    private int _seconds = 1;

    public TimeSpan OnEmpty()
    {
        if (clock.GetElapsedTime(_idleSince) >= TimeSpan.FromMinutes(1))
        {
            _seconds = Math.Min(5, _seconds * 2);
        }

        return TimeSpan.FromSeconds(_seconds);
    }

    public TimeSpan Reset()
    {
        _idleSince = clock.GetTimestamp();
        _seconds = 1;
        return TimeSpan.FromSeconds(_seconds);
    }
}
