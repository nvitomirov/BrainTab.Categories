using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Configurations;

internal sealed record GameAlphabet(string Locale, string[] Alphabet);
internal sealed record DefaultCategory(string Id, int SortOrder);
internal sealed record DefaultCategoryTranslation(string CategoryId, string Locale, string Name);

internal static class GameCatalogMapping
{
    public static void Configure(ModelBuilder model)
    {
        model.Entity<GameAlphabet>(entity =>
        {
            entity.ToTable("game_alphabets");
            entity.HasKey(row => row.Locale);
            entity.Property(row => row.Locale).HasColumnName("locale");
            entity.Property(row => row.Alphabet).HasColumnName("alphabet").HasColumnType("text[]");
        });
        model.Entity<DefaultCategory>(entity =>
        {
            entity.ToTable("default_categories");
            entity.HasKey(row => row.Id);
            entity.Property(row => row.Id).HasColumnName("id");
            entity.Property(row => row.SortOrder).HasColumnName("sort_order");
            entity.HasIndex(row => row.SortOrder).IsUnique();
        });
        model.Entity<DefaultCategoryTranslation>(entity =>
        {
            entity.ToTable("default_category_translations");
            entity.HasKey(row => new { row.CategoryId, row.Locale });
            entity.Property(row => row.CategoryId).HasColumnName("category_id");
            entity.Property(row => row.Locale).HasColumnName("locale");
            entity.Property(row => row.Name).HasColumnName("name");
            entity.HasOne<DefaultCategory>().WithMany().HasForeignKey(row => row.CategoryId);
            entity.HasOne<GameAlphabet>().WithMany().HasForeignKey(row => row.Locale);
        });
    }
}
