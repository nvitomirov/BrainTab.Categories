using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

[Table("room_connections")]
internal sealed class RoomConnection
{
    [Key, Column("member_id")] public Guid MemberId { get; set; }
    [Column("connection_id")] public string? ConnectionId { get; set; }
    [Column("tab_id")] public Guid? TabId { get; set; }
    [Column("connected_at")] public DateTimeOffset ConnectedAt { get; set; }
    [Column("expires_at")] public DateTimeOffset ExpiresAt { get; set; }
}
