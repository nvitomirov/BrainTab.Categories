using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NUnit.Framework;

namespace BrainTab.Categories.Infrastructure.UnitTests.Persistence.Outbox;

public class OutboxWorkerTests
{
    [Test]
    public async Task RepeatedRegistrationHasExactlyOneDispatcherAndOneIndependentSampler()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddOutboxProcessing();
        services.AddOutboxProcessing();
        await using var provider = services.BuildServiceProvider();
        var workers = provider.GetServices<IHostedService>().ToArray();
        workers.OfType<OutboxWorker>().Should().ContainSingle();
        workers.OfType<OutboxBacklogWorker>().Should().ContainSingle();
    }

    [TestCase(false, TestName = "Worker_PollsInANewScopeWhenThereIsNoWork")]
    [TestCase(true, TestName = "Worker_RetriesInANewScopeWhenDispatcherResolutionFails")]
    public async Task Worker_UsesANewScopeForTheNextAttempt(bool failFirstAttempt)
    {
        var firstScope = new TaskCompletionSource<IServiceProvider>(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondScope = new TaskCompletionSource<IServiceProvider>(TaskCreationOptions.RunContinuationsAsynchronously);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<CategoriesDbContext>();
        services.AddOutboxProcessing();
        services.AddScoped(scope =>
        {
            var isFirstAttempt = firstScope.TrySetResult(scope);
            if (isFirstAttempt && failFirstAttempt)
            {
                throw new InvalidOperationException("The dispatcher could not be resolved.");
            }

            if (!isFirstAttempt)
            {
                secondScope.TrySetResult(scope);
            }

            return new OutboxDispatcher(scope.GetRequiredService<CategoriesDbContext>(), [], TimeProvider.System);
        });

        await using var provider = services.BuildServiceProvider(validateScopes: true);
        var worker = provider.GetServices<IHostedService>().OfType<OutboxWorker>().Single();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await worker.StartAsync(timeout.Token);

        try
        {
            var nextScope = await secondScope.Task.WaitAsync(timeout.Token);
            nextScope.Should().NotBeSameAs(await firstScope.Task);
        }
        finally
        {
            await worker.StopAsync(timeout.Token);
        }

        worker.ExecuteTask!.IsCompleted.Should().BeTrue();
        worker.ExecuteTask.IsFaulted.Should().BeFalse();
        var poll = provider.GetRequiredService<WorkerHealthTracker>()[WorkerName.OutboxWorker].Read();
        poll.Status.Should().Be(PollStatus.Failed);
        poll.LastSuccess.Should().BeNull();
    }
}
