using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace BrainTab.Categories.Infrastructure.Persistence;

// One observer per context. Commands and workers can both own the transaction.
// A retry in the same context must never publish a previous transaction's events.
internal sealed class GameCommitObserver : DbTransactionInterceptor
{
    private Guid pendingId;
    private Action? pending;

    internal void Track(Guid id, Action record)
    {
        if (pendingId != id)
        {
            pending = null;
            pendingId = id;
        }
        pending += record;
    }

    public override void TransactionCommitted(DbTransaction transaction, TransactionEndEventData eventData)
    {
        if (pendingId != eventData.TransactionId) return;
        var record = pending;
        pending = null;
        record?.Invoke();
    }

    public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        TransactionCommitted(transaction, eventData);
        return Task.CompletedTask;
    }
}
