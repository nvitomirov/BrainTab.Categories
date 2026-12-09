using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Scattegories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRoundAnsweringState : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "review",
                table: "rounds",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "answers",
                table: "round_submissions",
                type: "jsonb",
                nullable: false,
                defaultValueSql: "'[]'::jsonb");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "submitted_at",
                table: "round_submissions",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "review",
                table: "rounds");

            migrationBuilder.DropColumn(
                name: "answers",
                table: "round_submissions");

            migrationBuilder.DropColumn(
                name: "submitted_at",
                table: "round_submissions");
        }
    }
}
