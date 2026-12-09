using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Scattegories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class IndexRoundsPendingExpiration : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_rounds_pending_expiration",
                table: "rounds",
                columns: new[] { "ends_at", "id" },
                filter: "review IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_rounds_pending_expiration",
                table: "rounds");
        }
    }
}
