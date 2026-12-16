using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RoomLifecycle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_room_members_room_id_participant_id",
                table: "room_members");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "disconnected_at",
                table: "room_members",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "left_at",
                table: "room_members",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ready_for_next",
                table: "room_members",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "reconnect_deadline",
                table: "room_members",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<short>(
                name: "status",
                table: "room_members",
                type: "smallint",
                nullable: false,
                defaultValue: (short)0);

            migrationBuilder.CreateTable(
                name: "room_connections",
                columns: table => new
                {
                    member_id = table.Column<Guid>(type: "uuid", nullable: false),
                    connection_id = table.Column<string>(type: "text", nullable: true),
                    tab_id = table.Column<Guid>(type: "uuid", nullable: true),
                    connected_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_room_connections", x => x.member_id);
                    table.ForeignKey(
                        name: "FK_room_connections_room_members_member_id",
                        column: x => x.member_id,
                        principalTable: "room_members",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("""
                UPDATE room_members m SET ready_for_next = true
                FROM round_submissions s JOIN rounds r ON r.id = s.round_id
                WHERE m.id = s.member_id AND s.ready_for_next
                  AND NOT EXISTS (SELECT 1 FROM rounds newer WHERE newer.room_id = r.room_id AND newer.round_number > r.round_number);
                """);

            migrationBuilder.CreateIndex(
                name: "IX_room_members_reconnect_deadline",
                table: "room_members",
                column: "reconnect_deadline");

            migrationBuilder.CreateIndex(
                name: "IX_room_members_room_id_participant_id",
                table: "room_members",
                columns: new[] { "room_id", "participant_id" },
                unique: true,
                filter: "left_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_room_connections_connection_id",
                table: "room_connections",
                column: "connection_id");

            migrationBuilder.CreateIndex(
                name: "IX_room_connections_expires_at",
                table: "room_connections",
                column: "expires_at");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "room_connections");

            migrationBuilder.DropIndex(
                name: "IX_room_members_reconnect_deadline",
                table: "room_members");

            migrationBuilder.DropIndex(
                name: "IX_room_members_room_id_participant_id",
                table: "room_members");

            migrationBuilder.DropColumn(
                name: "disconnected_at",
                table: "room_members");

            migrationBuilder.DropColumn(
                name: "left_at",
                table: "room_members");

            migrationBuilder.DropColumn(
                name: "ready_for_next",
                table: "room_members");

            migrationBuilder.DropColumn(
                name: "reconnect_deadline",
                table: "room_members");

            migrationBuilder.DropColumn(
                name: "status",
                table: "room_members");

            migrationBuilder.CreateIndex(
                name: "IX_room_members_room_id_participant_id",
                table: "room_members",
                columns: new[] { "room_id", "participant_id" },
                unique: true);
        }
    }
}
