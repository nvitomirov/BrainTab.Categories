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
        using var listener = Listener(doubles, longs);

        GameTelemetry.RecordCommand("SaveAnswer", "success", TimeSpan.FromMilliseconds(250));
        GameTelemetry.RecordRoundTransition(TimeSpan.FromSeconds(6));
        GameTelemetry.RecordOutboxDispatch("retry", TimeSpan.FromMilliseconds(50));
        GameTelemetry.SetRoundBacklog(2, TimeSpan.FromSeconds(7));
        GameTelemetry.SetOutboxBacklog(3, TimeSpan.FromSeconds(12));
        listener.RecordObservableInstruments();

        var command = doubles.Single(item => item.Name == "game_command_duration_seconds");
        command.Value.Should().Be(0.25);
        command.Tags.Should().Equal("command", "outcome");
        doubles.Single(item => item.Name == "game_round_transition_delay_seconds").Value.Should().Be(6);
        doubles.Single(item => item.Name == "outbox_dispatch_duration_seconds").Tags.Should().Equal("outcome");
        longs.Should().Contain(item => item.Name == "round_expiration_pending" && item.Value == 2);
        longs.Should().Contain(item => item.Name == "outbox_pending_messages" && item.Value == 3);
        doubles.Should().Contain(item => item.Name == "round_expiration_oldest_age_seconds" && item.Value == 7);
        doubles.Should().Contain(item => item.Name == "outbox_oldest_message_age_seconds" && item.Value == 12);
        longs.Should().Contain(item => item.Name == "outbox_backlog_sample_available" && item.Value == 1);
        doubles.SelectMany(item => item.Tags).Should().NotContain(tag =>
            tag.Contains("room", StringComparison.OrdinalIgnoreCase)
            || tag.Contains("player", StringComparison.OrdinalIgnoreCase));
    }

    [Test]
    public void FailedBacklogSampleKeepsLastKnownValuesButIsUnavailable()
    {
        var doubles = new List<(string Name, double Value, string[] Tags)>();
        var longs = new List<(string Name, long Value, string[] Tags)>();
        using var listener = Listener(doubles, longs);
        GameTelemetry.SetOutboxBacklog(4, TimeSpan.FromSeconds(13));
        GameTelemetry.SetOutboxBacklogUnavailable();
        listener.RecordObservableInstruments();
        longs.Should().Contain(item => item.Name == "outbox_pending_messages" && item.Value == 4);
        doubles.Should().Contain(item => item.Name == "outbox_oldest_message_age_seconds" && item.Value == 13);
        longs.Should().Contain(item => item.Name == "outbox_backlog_sample_available" && item.Value == 0);
    }

    [Test]
    public void ClampsNegativeDurationsAndBacklogValues()
    {
        var doubles = new List<(string Name, double Value, string[] Tags)>();
        var longs = new List<(string Name, long Value, string[] Tags)>();
        using var listener = Listener(doubles, longs);

        GameTelemetry.RecordRoundTransition(TimeSpan.FromSeconds(-1));
        GameTelemetry.SetRoundBacklog(-1, TimeSpan.FromSeconds(-2));
        GameTelemetry.SetOutboxBacklog(-1, TimeSpan.FromSeconds(-2));
        listener.RecordObservableInstruments();

        doubles.Select(item => item.Value).Should().OnlyContain(value => value >= 0);
        longs.Select(item => item.Value).Should().OnlyContain(value => value >= 0);
    }

    private static MeterListener Listener(
        List<(string Name, double Value, string[] Tags)> doubles,
        List<(string Name, long Value, string[] Tags)> longs)
    {
        var listener = new MeterListener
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
        return listener;
    }
}
