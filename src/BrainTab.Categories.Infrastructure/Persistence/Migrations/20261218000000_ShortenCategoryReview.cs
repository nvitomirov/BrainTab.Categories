using Microsoft.EntityFrameworkCore.Migrations;

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations;

public partial class ShortenCategoryReview : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.AlterColumn<long>("review_duration_ticks", "rounds", type: "bigint",
            nullable: false, defaultValue: 150000000L, oldClrType: typeof(long), oldType: "bigint",
            oldDefaultValue: 200000000L);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.AlterColumn<long>("review_duration_ticks", "rounds", type: "bigint",
            nullable: false, defaultValue: 200000000L, oldClrType: typeof(long), oldType: "bigint",
            oldDefaultValue: 150000000L);
}
