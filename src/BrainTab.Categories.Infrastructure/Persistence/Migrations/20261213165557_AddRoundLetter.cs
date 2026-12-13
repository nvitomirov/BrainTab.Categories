using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRoundLetter : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "letter",
                table: "rounds",
                type: "character varying(2)",
                maxLength: 2,
                nullable: false,
                defaultValue: "A");

            migrationBuilder.Sql("ALTER TABLE rounds ALTER COLUMN letter DROP DEFAULT");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "letter",
                table: "rounds");
        }
    }
}
