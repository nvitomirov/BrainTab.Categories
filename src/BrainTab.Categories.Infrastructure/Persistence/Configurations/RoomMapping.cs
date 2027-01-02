using BrainTab.Categories.Domain.Rooms;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed class RoomMapping : IEntityTypeConfiguration<Room>
{
    internal const string Version = "Version";
    internal const string ColumnPosition = "Position";

    public void Configure(EntityTypeBuilder<Room> entity)
    {
        entity.ToTable("rooms");
        entity.Property(room => room.Id).HasColumnName("id").ValueGeneratedNever();
        entity.Property(room => room.Code).HasColumnName("code");
        entity.Property(room => room.HostMemberId).HasColumnName("host_member_id");
        entity.Property(room => room.Status).HasColumnName("status").HasConversion<string>();
        entity.Property<int>(Version).HasColumnName("version");
        entity.HasIndex(room => room.Code).IsUnique();

        entity.Ignore(room => room.Columns);
        entity.Ignore(room => room.PlayerCapacity);
        entity.Ignore(room => room.PlayerCount);
        entity.Ignore(room => room.PlayerJoinedEvents);
        entity.HasMany(room => room.Members).WithOne().HasForeignKey("RoomId").IsRequired();
        entity.Navigation(room => room.Members).HasField("_members").UsePropertyAccessMode(PropertyAccessMode.Field);

        entity.OwnsOne(room => room.Configuration, configuration =>
        {
            configuration.Property<Guid>("RoomId").HasColumnName("id");
            configuration.Property(settings => settings.PreviewLetters).HasColumnName("preview_letters").HasDefaultValue(false);
            configuration.Property(settings => settings.PlayerCapacity).HasColumnName("player_capacity");
            configuration.Property(settings => settings.GameLanguage).HasColumnName("game_language")
                .HasDefaultValue(GameLanguage.DefaultLocale).IsRequired();
            configuration.Ignore(settings => settings.Alphabet);
            configuration.Property<string[]>("_alphabet").HasColumnName("alphabet").HasColumnType("text[]").IsRequired();
            configuration.Property(settings => settings.RoundDuration)
                .HasConversion(duration => duration.Ticks, ticks => TimeSpan.FromTicks(ticks))
                .HasColumnName("round_duration_ticks");
            configuration.Ignore(settings => settings.ReviewDurationPerCategory);
            configuration.OwnsMany(settings => settings.Columns, columns =>
            {
                columns.ToTable("room_columns");
                columns.WithOwner().HasForeignKey("RoomId");
                columns.Property<Guid>("RoomId").HasColumnName("room_id");
                columns.Property<Guid>("Id").HasColumnName("id").ValueGeneratedOnAdd();
                columns.HasKey("Id");
                columns.Property(column => column.Key).HasColumnName("column_key");
                columns.Property(column => column.Label).HasColumnName("label");
                columns.Property<int>(ColumnPosition).HasColumnName("position");
                columns.HasIndex("RoomId", ColumnPosition).IsUnique();
            });
            configuration.Navigation(settings => settings.Columns)
                .HasField("_columns")
                .UsePropertyAccessMode(PropertyAccessMode.Field);
        });
        entity.Navigation(room => room.Configuration).IsRequired();
    }
}
