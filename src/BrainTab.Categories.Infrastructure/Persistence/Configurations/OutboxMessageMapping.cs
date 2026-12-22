using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed class OutboxMessageMapping : IEntityTypeConfiguration<OutboxMessage>
{
    public void Configure(EntityTypeBuilder<OutboxMessage> entity)
    {
        entity.ToTable("outbox_messages");
        entity.Property(message => message.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(message => message.EventType).HasColumnName("event_type");
        entity.Property(message => message.Payload).HasColumnName("payload").HasColumnType("jsonb");
        entity.Property(message => message.TraceParent).HasColumnName("trace_parent").HasMaxLength(55)
            .HasConversion(value => value, value => OutboxMessage.ValidateTraceParent(value));
        entity.Property(message => message.OccurredAt).HasColumnName("occurred_at");
        entity.Property(message => message.ProcessedAt).HasColumnName("processed_at");
        entity.Property(message => message.AttemptCount).HasColumnName("attempt_count").HasDefaultValue(0);
        entity.Property(message => message.NextAttemptAt).HasColumnName("next_attempt_at");
        entity.Property(message => message.LastError).HasColumnName("last_error");
        entity.Property(message => message.InvalidAt).HasColumnName("invalid_at");
    }
}
