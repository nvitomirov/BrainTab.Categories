using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRoomGameLanguage : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "game_language",
                table: "rooms",
                type: "character varying(7)",
                maxLength: 7,
                nullable: false,
                defaultValue: "sr-Latn");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "game_language",
                table: "rooms");
        }
    }
}
