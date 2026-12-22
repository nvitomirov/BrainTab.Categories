using System.Diagnostics.Metrics;
using BrainTab.Categories.Application.Diagnostics;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Diagnostics;

[NonParallelizable]
public sealed class GameTelemetryTests
{
    [Test]
    public void RecordsBoundedDurationsAndBacklogSnapshots()
    {
        var doubles = new List<(string Name, double Value, string[] Tags)>();
        var longs = new List<(string Name, long Value, string[] Tags)>();
        using var listener = new MeterListener
        {
            InstrumentPublished = (instrument, current) =>
            {
                if (instrument.Meter.Name == GameTelemetry.MeterName)
                    current.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
            doubles.Add((instrument.Name, value, tags.ToArray().Select(tag => tag.Key).ToArray())));
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
            longs.Add((instrument.Name, value, tags.ToArray().Select(tag => tag.Key).ToArray())));
        listener.Start();

        GameTelemetry.RecordCommand("SaveAnswer", "success", TimeSpan.FromMilliseconds(250));
        GameTelemetry.RecordRoundTransition(TimeSpan.FromSeconds(6));
        GameTelemetry.RecordOutboxDispatch("retry", TimeSpan.FromMilliseconds(50));
        GameTelemetry.SetRoundBacklog(2, TimeSpan.FromSeconds(7));
        GameTelemetry.SetOutboxBacklog(3, TimeSpan.FromSeconds(12));
        listener.RecordObservableInstruments();

        doubles.Should().Contain(item => item.Name == "game_command_duration_seconds"
            && item.Value == 0.25 && item.Tags.SequenceEqual(["command", "outcome"]));
        doubles.Should().Contain(item => item.Name == "game_round_transition_delay_seconds"
            && item.Value == 6 && item.Tags.Length == 0);
        doubles.Should().Contain(item => item.Name == "outbox_dispatch_duration_seconds"
            && item.Tags.SequenceEqual(["outcome"]));
        longs.Should().Contain(item => item.Name == "round_expiration_pending" && item.Value == 2);
        longs.Should().Contain(item => item.Name == "outbox_pending_messages" && item.Value == 3);
        doubles.Should().Contain(item => item.Name == "round_expiration_oldest_age_seconds" && item.Value == 7);
        doubles.Should().Contain(item => item.Name == "outbox_oldest_message_age_seconds" && item.Value == 12);
        doubles.SelectMany(item => item.Tags).Should().NotContain(tag =>
            tag.Contains("room", StringComparison.OrdinalIgnoreCase)
            || tag.Contains("player", StringComparison.OrdinalIgnoreCase));
    }

    [Test]
    public void ClampsNegativeDurationsAndBacklogValues()
    {
        var values = new List<double>();
        var counts = new List<long>();
        using var listener = new MeterListener
        {
            InstrumentPublished = (instrument, current) =>
            {
                if (instrument.Meter.Name == GameTelemetry.MeterName)
                    current.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<double>((_, value, _, _) => values.Add(value));
        listener.SetMeasurementEventCallback<long>((_, value, _, _) => counts.Add(value));
        listener.Start();

        GameTelemetry.RecordRoundTransition(TimeSpan.FromSeconds(-1));
        GameTelemetry.SetRoundBacklog(-1, TimeSpan.FromSeconds(-2));
        GameTelemetry.SetOutboxBacklog(-1, TimeSpan.FromSeconds(-2));
        listener.RecordObservableInstruments();

        values.Should().OnlyContain(value => value >= 0);
        counts.Should().OnlyContain(value => value >= 0);
    }
}
