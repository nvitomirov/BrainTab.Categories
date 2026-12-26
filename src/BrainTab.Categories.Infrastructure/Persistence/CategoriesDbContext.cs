using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Rooms;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence;

public sealed class CategoriesDbContext(DbContextOptions<CategoriesDbContext> options) : DbContext(options)
{
    private readonly GameCommitObserver gameCommits = new();

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        base.OnConfiguring(optionsBuilder);
        optionsBuilder.AddInterceptors(gameCommits);
    }

    internal void OnGameCommit(Action record)
    {
        if (Database.CurrentTransaction is { } transaction)
            gameCommits.Track(transaction.TransactionId, record);
    }

    internal DbSet<Room> Rooms => Set<Room>();
    internal DbSet<RoomCommandReceipt> RoomCommandReceipts => Set<RoomCommandReceipt>();
    internal DbSet<Round> Rounds => Set<Round>();
    internal DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();
    internal DbSet<Participant> Participants => Set<Participant>();
    internal DbSet<ParticipantSession> ParticipantSessions => Set<ParticipantSession>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfiguration(new RoomMapping());
        GameCatalogMapping.Configure(modelBuilder);
        modelBuilder.Entity<RoomConnection>().HasOne<RoomMember>().WithOne().HasForeignKey<RoomConnection>(c => c.MemberId);
        modelBuilder.Entity<RoomConnection>().HasIndex(c => c.ConnectionId);
        modelBuilder.Entity<RoomConnection>().HasIndex(c => c.ExpiresAt);
        modelBuilder.ApplyConfiguration(new RoomMemberMapping());
        modelBuilder.ApplyConfiguration(new RoundMapping());
        modelBuilder.Entity<StoredPlayerScore>().HasOne<Round>().WithMany().HasForeignKey(p => p.RoundId);
        modelBuilder.Entity<StoredAnswerScore>().HasOne<StoredPlayerScore>().WithMany()
            .HasForeignKey(a => new { a.RoundId, a.MemberId });
        modelBuilder.ApplyConfiguration(new OutboxMessageMapping());
        modelBuilder.ApplyConfiguration(new ParticipantMapping());
        modelBuilder.ApplyConfiguration(new ParticipantSessionMapping());
        modelBuilder.Entity<RoomCommandReceipt>(entity =>
        {
            entity.ToTable("room_command_receipts");
            entity.HasKey(receipt => new { receipt.ParticipantId, receipt.CommandId });
            entity.Property(receipt => receipt.ParticipantId).HasColumnName("participant_id");
            entity.Property(receipt => receipt.CommandId).HasColumnName("command_id");
            entity.Property(receipt => receipt.RequestHash).HasColumnName("request_hash");
            entity.Property(receipt => receipt.Result).HasColumnName("result").HasColumnType("jsonb");
            entity.HasOne<Participant>().WithMany().HasForeignKey(receipt => receipt.ParticipantId);
        });
    }
}
