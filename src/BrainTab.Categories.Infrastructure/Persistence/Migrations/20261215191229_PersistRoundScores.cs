using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PersistRoundScores : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "scored_at",
                table: "rounds",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "round_player_results",
                columns: table => new
                {
                    round_id = table.Column<Guid>(type: "uuid", nullable: false),
                    member_id = table.Column<Guid>(type: "uuid", nullable: false),
                    total_score = table.Column<int>(type: "integer", nullable: false),
                    rank = table.Column<int>(type: "integer", nullable: false),
                    calculated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_round_player_results", x => new { x.round_id, x.member_id });
                    table.ForeignKey(
                        name: "FK_round_player_results_rounds_round_id",
                        column: x => x.round_id,
                        principalTable: "rounds",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "round_answer_results",
                columns: table => new
                {
                    round_id = table.Column<Guid>(type: "uuid", nullable: false),
                    member_id = table.Column<Guid>(type: "uuid", nullable: false),
                    category_key = table.Column<string>(type: "text", nullable: false),
                    answer = table.Column<string>(type: "text", nullable: false),
                    points = table.Column<short>(type: "smallint", nullable: false),
                    reason = table.Column<short>(type: "smallint", nullable: false),
                    rejection_votes = table.Column<short>(type: "smallint", nullable: false),
                    eligible_voters = table.Column<short>(type: "smallint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_round_answer_results", x => new { x.round_id, x.member_id, x.category_key });
                    table.ForeignKey(
                        name: "FK_round_answer_results_round_player_results_round_id_member_id",
                        columns: x => new { x.round_id, x.member_id },
                        principalTable: "round_player_results",
                        principalColumns: new[] { "round_id", "member_id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_rounds_pending_scores",
                table: "rounds",
                column: "id",
                filter: "review_completed_at IS NOT NULL AND scored_at IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "round_answer_results");

            migrationBuilder.DropTable(
                name: "round_player_results");

            migrationBuilder.DropIndex(
                name: "ix_rounds_pending_scores",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "scored_at",
                table: "rounds");
        }
    }
}
