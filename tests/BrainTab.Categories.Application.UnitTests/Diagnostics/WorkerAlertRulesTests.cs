using System.Text.RegularExpressions;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Diagnostics;

public sealed class WorkerAlertRulesTests
{
    private static readonly string Rules = File.ReadAllText(
        Path.Combine(TestContext.CurrentContext.TestDirectory, "worker-alerts.yaml"));

    [TestCase("BrainTabSlowCommands", 0.5, 600)]
    [TestCase("BrainTabRoundExpirationDelayed", 5, 10)]
    [TestCase("BrainTabOutboxBacklog", 30, 30)]
    public void ConfiguredRuleFiresOnlyAfterAContinuousBreachAndRecovers(
        string alert, double expectedThreshold, int expectedWindowSeconds)
    {
        var block = Regex.Match(Rules,
            $@"alert:\s*{alert}(?<body>[\s\S]*?)(?=\n\s*- alert:|\z)").Groups["body"].Value;
        var threshold = double.Parse(Regex.Match(block, @">\s*(?<value>[0-9.]+)")
            .Groups["value"].Value, System.Globalization.CultureInfo.InvariantCulture);
        var window = Duration(Regex.Match(block, @"\n\s*for:\s*(?<value>\d+[sm])")
            .Groups["value"].Value);

        threshold.Should().Be(expectedThreshold);
        window.Should().Be(TimeSpan.FromSeconds(expectedWindowSeconds));

        var state = new RuleState(threshold, window);
        state.Observe(DateTimeOffset.UnixEpoch, threshold + 0.001).Should().BeFalse();
        state.Observe(DateTimeOffset.UnixEpoch + window - TimeSpan.FromMilliseconds(1),
            threshold + 0.001).Should().BeFalse();
        state.Observe(DateTimeOffset.UnixEpoch + window, threshold + 0.001).Should().BeTrue();
        state.Observe(DateTimeOffset.UnixEpoch + window + TimeSpan.FromSeconds(1),
            threshold - 0.001).Should().BeFalse();
    }

    private static TimeSpan Duration(string value) => value[^1] switch
    {
        's' => TimeSpan.FromSeconds(int.Parse(value[..^1])),
        'm' => TimeSpan.FromMinutes(int.Parse(value[..^1])),
        _ => throw new InvalidOperationException($"Unsupported duration {value}.")
    };

    private sealed class RuleState(double threshold, TimeSpan required)
    {
        private DateTimeOffset? breachedAt;

        public bool Observe(DateTimeOffset at, double value)
        {
            if (value <= threshold)
            {
                breachedAt = null;
                return false;
            }

            breachedAt ??= at;
            return at - breachedAt >= required;
        }
    }
}
