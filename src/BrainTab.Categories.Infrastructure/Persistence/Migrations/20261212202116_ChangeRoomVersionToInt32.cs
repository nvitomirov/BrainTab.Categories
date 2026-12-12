using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ChangeRoomVersionToInt32 : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM rooms WHERE version NOT BETWEEN -2147483648 AND 2147483647) THEN
                        RAISE EXCEPTION 'Cannot convert rooms.version to integer. A room version exceeds the Int32 range.'
                            USING ERRCODE = '22003';
                    END IF;
                END $$;
                """);

            migrationBuilder.AlterColumn<int>(
                name: "version",
                table: "rooms",
                type: "integer",
                nullable: false,
                oldClrType: typeof(long),
                oldType: "bigint");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<long>(
                name: "version",
                table: "rooms",
                type: "bigint",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "integer");
        }
    }
}
