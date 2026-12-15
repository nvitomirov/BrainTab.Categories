using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class TrackReviewDeadlines : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "review_completed_at",
                table: "rounds",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "review_ends_at",
                table: "rounds",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.Sql("""
                UPDATE rounds SET review_ends_at = (review->>'reviewEndsAt')::timestamptz
                WHERE review IS NOT NULL;
                """);

            migrationBuilder.CreateIndex(
                name: "ix_rounds_pending_review",
                table: "rounds",
                columns: new[] { "review_ends_at", "id" },
                filter: "review_ends_at IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_rounds_pending_review",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "review_completed_at",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "review_ends_at",
                table: "rounds");
        }
    }
}
