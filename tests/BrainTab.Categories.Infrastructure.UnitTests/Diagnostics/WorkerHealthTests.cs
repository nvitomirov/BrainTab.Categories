using System.Diagnostics.Metrics;
using BrainTab.Categories.Infrastructure.Diagnostics;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Diagnostics;

public class WorkerHealthTests
{
    [Test]
    public void NoSuccessAllowsStartupGraceAndExactlyOneMinuteBeforeReportingAStall()
    {
        var clock = new ManualClock();
        using var tracker = new WorkerHealthTracker(clock);
        var worker = tracker[WorkerName.OutboxWorker];
        clock.Advance(100);
        Assert.That(worker.Read().Status, Is.EqualTo(PollStatus.Disabled));
        Assert.That(worker.Read().Stalled, Is.False);
        worker.Start();
        Assert.That(worker.Read().Status, Is.EqualTo(PollStatus.Starting));
        worker.BeginPoll();
        worker.FailPendingPoll();
        clock.Advance(90);
        Assert.That(worker.Read().Stalled, Is.False);
        clock.Advance(0.01);
        Assert.That(worker.Read().Stalled, Is.True);
        Assert.That(worker.Read().LastSuccess, Is.Null);
        worker.Succeeded(false);
        Assert.That(worker.Read().Stalled, Is.False);
        Assert.That(worker.Read().Status, Is.EqualTo(PollStatus.Idle));
    }

    [Test]
    public void FailedChecksDoNotRefreshSuccessAndAnEmptyPollRecoversWithoutARealTimer()
    {
        var clock = new ManualClock();
        using var tracker = new WorkerHealthTracker(clock);
        var worker = tracker[WorkerName.RoundExpirationWorker];
        worker.Start();
        worker.Succeeded(true);
        var success = clock.GetUtcNow();
        Assert.That(worker.Read().Status, Is.EqualTo(PollStatus.Active));
        clock.Advance(60);
        worker.BeginPoll();
        worker.FailPendingPoll();
        Assert.That(worker.Read().LastSuccess, Is.EqualTo(success));
        Assert.That(worker.Read().Status, Is.EqualTo(PollStatus.Failed));
        Assert.That(worker.Read().Stalled, Is.False);
        clock.Advance(0.01);
        Assert.That(worker.Read().Stalled, Is.True);
        worker.Succeeded(false);
        Assert.That(worker.Read().LastSuccess, Is.EqualTo(clock.GetUtcNow()));
        Assert.That(worker.Read().Stalled, Is.False);
    }

    [Test]
    public void ProcessingErrorsDoNotReplaceThePollOutcomeButAFailedRescanDoes()
    {
        var clock = new ManualClock();
        using var tracker = new WorkerHealthTracker(clock);
        var worker = tracker[WorkerName.RoomLifecycleWorker];
        worker.Start();
        worker.BeginPoll();
        worker.Succeeded(true);
        var success = worker.Read();
        worker.FailPendingPoll();
        Assert.That(worker.Read(), Is.EqualTo(success));
        worker.BeginPoll();
        clock.Advance(2);
        worker.FailPendingPoll();
        Assert.That(worker.Read(), Is.EqualTo(success with { Status = PollStatus.Failed }));
    }

    [Test]
    public void AWorkerBlockedBeforeTheFirstPollStallsEvenWithoutAnException()
    {
        var clock = new ManualClock();
        using var tracker = new WorkerHealthTracker(clock);
        var worker = tracker[WorkerName.RoomLifecycleWorker];
        worker.Start();
        clock.Advance(91);
        Assert.That(worker.Read(), Is.EqualTo(new WorkerSnapshot(PollStatus.Starting, null, true)));
        worker.Start();
        Assert.That(worker.Read(), Is.EqualTo(new WorkerSnapshot(PollStatus.Starting, null, false)));
    }

    [Test]
    public void ObservationsAreIsolatedByWorkerAndHostAndDetectABlockedLoop()
    {
        var clock = new ManualClock();
        using var first = new WorkerHealthTracker(clock);
        using var second = new WorkerHealthTracker(clock);
        using var listener = new MeterListener();
        var values = new Dictionary<(object Host, string Worker, string Name), double>();
        listener.InstrumentPublished = (instrument, l) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.Workers") l.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            Assert.That(tags.Length, Is.EqualTo(1));
            Assert.That(tags[0].Key, Is.EqualTo("worker"));
            values.Add((instrument.Meter.Scope!, (string)tags[0].Value!, instrument.Name), value);
        });
        listener.Start();
        const WorkerName name = WorkerName.RoomLifecycleWorker;
        first[name].Start();
        second[name].Start();
        first[name].Succeeded(false);
        var seconds = clock.GetUtcNow().ToUnixTimeSeconds();
        clock.Advance(61);
        second[name].Succeeded(true);
        listener.RecordObservableInstruments();
        Assert.That(values[(first, name.ToString(), "worker_last_success_timestamp_seconds")], Is.EqualTo(seconds));
        Assert.That(values[(first, name.ToString(), "worker_stalled")], Is.EqualTo(1));
        Assert.That(values[(second, name.ToString(), "worker_stalled")], Is.Zero);
        Assert.That(values[(second, name.ToString(), "worker_poll_status")], Is.EqualTo(3));
        Assert.That(values[(first, "OutboxWorker", "worker_enabled")], Is.Zero);
        Assert.That(values[(first, name.ToString(), "worker_enabled")], Is.EqualTo(1));
        Assert.That(values.ContainsKey((first, "OutboxWorker", "worker_last_success_timestamp_seconds")), Is.False);
    }

    private sealed class ManualClock : TimeProvider
    {
        private long ticks;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => ticks;
        public override DateTimeOffset GetUtcNow() => DateTimeOffset.UnixEpoch.AddDays(1).AddTicks(ticks);
        public void Advance(double seconds) => ticks += TimeSpan.FromSeconds(seconds).Ticks;
    }
}
