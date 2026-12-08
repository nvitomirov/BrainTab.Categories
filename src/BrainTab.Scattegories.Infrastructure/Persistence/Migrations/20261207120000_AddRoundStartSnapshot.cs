using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Scattegories.Infrastructure.Persistence.Migrations;

public partial class AddRoundStartSnapshot : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "review_duration_ticks",
            table: "rounds",
            type: "bigint",
            nullable: false,
            defaultValue: 200000000L);

        migrationBuilder.CreateTable(
            name: "round_categories",
            columns: table => new
            {
                round_id = table.Column<Guid>(type: "uuid", nullable: false),
                position = table.Column<int>(type: "integer", nullable: false),
                category_key = table.Column<string>(type: "text", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_round_categories", row => new { row.round_id, row.position });
                table.ForeignKey("FK_round_categories_rounds_round_id", row => row.round_id, "rounds", "id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "round_submissions",
            columns: table => new
            {
                round_id = table.Column<Guid>(type: "uuid", nullable: false),
                member_id = table.Column<Guid>(type: "uuid", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_round_submissions", row => new { row.round_id, row.member_id });
                table.ForeignKey("FK_round_submissions_rounds_round_id", row => row.round_id, "rounds", "id",
                    onDelete: ReferentialAction.Cascade);
            });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "round_submissions");
        migrationBuilder.DropTable(name: "round_categories");
        migrationBuilder.DropColumn(name: "review_duration_ticks", table: "rounds");
    }
}
