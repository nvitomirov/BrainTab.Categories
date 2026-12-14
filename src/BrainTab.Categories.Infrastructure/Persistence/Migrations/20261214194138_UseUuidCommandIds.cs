using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class UseUuidCommandIds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Text keys were case-sensitive. Keep original spellings for rollback.
            migrationBuilder.Sql("""
                ALTER TABLE room_command_receipts ADD COLUMN legacy_command_id text;
                WITH candidates AS (
                    SELECT participant_id, command_id,
                        row_number() OVER (
                            PARTITION BY participant_id, lower(command_id)
                            ORDER BY command_id = lower(command_id) DESC, command_id
                        ) AS priority
                    FROM room_command_receipts
                )
                UPDATE room_command_receipts r
                SET legacy_command_id = r.command_id,
                    command_id = CASE
                        WHEN c.priority = 1 AND r.command_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                            THEN lower(r.command_id)
                        ELSE gen_random_uuid()::text
                    END
                FROM candidates c
                WHERE r.participant_id = c.participant_id AND r.command_id = c.command_id;
                ALTER TABLE room_command_receipts ALTER COLUMN command_id TYPE uuid USING command_id::uuid;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE room_command_receipts ALTER COLUMN command_id TYPE text USING command_id::text;
                UPDATE room_command_receipts SET command_id = legacy_command_id WHERE legacy_command_id IS NOT NULL;
                ALTER TABLE room_command_receipts DROP COLUMN legacy_command_id;
                """);
        }
    }
}
