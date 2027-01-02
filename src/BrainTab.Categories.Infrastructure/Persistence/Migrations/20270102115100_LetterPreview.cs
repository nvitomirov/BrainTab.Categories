using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class LetterPreview : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "discarded_letter",
                table: "rounds",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "is_previewing",
                table: "rounds",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "preview_letters",
                table: "rooms",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "discarded_letter",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "is_previewing",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "preview_letters",
                table: "rooms");
        }
    }
}
