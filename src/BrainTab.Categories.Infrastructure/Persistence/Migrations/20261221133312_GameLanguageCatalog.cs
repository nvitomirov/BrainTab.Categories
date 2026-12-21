using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BrainTab.Categories.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class GameLanguageCatalog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "letter",
                table: "rounds",
                type: "text",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(2)",
                oldMaxLength: 2);

            migrationBuilder.AlterColumn<string>(
                name: "game_language",
                table: "rooms",
                type: "text",
                nullable: false,
                defaultValue: "sr-Latn",
                oldClrType: typeof(string),
                oldType: "character varying(7)",
                oldMaxLength: 7,
                oldDefaultValue: "sr-Latn");

            migrationBuilder.AddColumn<string[]>(
                name: "alphabet",
                table: "rooms",
                type: "text[]",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "default_categories",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_default_categories", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "game_alphabets",
                columns: table => new
                {
                    locale = table.Column<string>(type: "text", nullable: false),
                    alphabet = table.Column<string[]>(type: "text[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_game_alphabets", x => x.locale);
                });

            migrationBuilder.CreateTable(
                name: "default_category_translations",
                columns: table => new
                {
                    category_id = table.Column<string>(type: "text", nullable: false),
                    locale = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_default_category_translations", x => new { x.category_id, x.locale });
                    table.ForeignKey(
                        name: "FK_default_category_translations_default_categories_category_id",
                        column: x => x.category_id,
                        principalTable: "default_categories",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_default_category_translations_game_alphabets_locale",
                        column: x => x.locale,
                        principalTable: "game_alphabets",
                        principalColumn: "locale",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_default_categories_sort_order",
                table: "default_categories",
                column: "sort_order",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_default_category_translations_locale",
                table: "default_category_translations",
                column: "locale");

            migrationBuilder.Sql("""
                INSERT INTO game_alphabets (locale, alphabet) VALUES
                    ('sr-Latn', string_to_array('A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž', ' ')),
                    ('en', string_to_array('A B C D E F G H I J K L M N O P Q R S T U V W X Y Z', ' '));

                INSERT INTO default_categories (id, sort_order) VALUES
                    ('city', 1), ('country', 2), ('mountain', 3), ('animal', 4),
                    ('plant', 5), ('object', 6), ('name', 7);

                INSERT INTO default_category_translations (category_id, locale, name) VALUES
                    ('city', 'sr-Latn', 'Grad'), ('city', 'en', 'City'),
                    ('country', 'sr-Latn', 'Država'), ('country', 'en', 'Country'),
                    ('mountain', 'sr-Latn', 'Planina'), ('mountain', 'en', 'Mountain'),
                    ('animal', 'sr-Latn', 'Životinja'), ('animal', 'en', 'Animal'),
                    ('plant', 'sr-Latn', 'Biljka'), ('plant', 'en', 'Plant'),
                    ('object', 'sr-Latn', 'Predmet'), ('object', 'en', 'Object'),
                    ('name', 'sr-Latn', 'Ime'), ('name', 'en', 'Name');

                UPDATE rooms AS r SET alphabet = a.alphabet
                FROM game_alphabets AS a WHERE a.locale = r.game_language;
                ALTER TABLE rooms ALTER COLUMN alphabet SET NOT NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "default_category_translations");

            migrationBuilder.DropTable(
                name: "default_categories");

            migrationBuilder.DropTable(
                name: "game_alphabets");

            migrationBuilder.DropColumn(
                name: "alphabet",
                table: "rooms");

            migrationBuilder.AlterColumn<string>(
                name: "letter",
                table: "rounds",
                type: "character varying(2)",
                maxLength: 2,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "text");

            migrationBuilder.AlterColumn<string>(
                name: "game_language",
                table: "rooms",
                type: "character varying(7)",
                maxLength: 7,
                nullable: false,
                defaultValue: "sr-Latn",
                oldClrType: typeof(string),
                oldType: "text",
                oldDefaultValue: "sr-Latn");
        }
    }
}
