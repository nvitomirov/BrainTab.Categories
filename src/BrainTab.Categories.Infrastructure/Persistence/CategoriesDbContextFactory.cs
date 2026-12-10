using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace BrainTab.Categories.Infrastructure.Persistence;

public sealed class CategoriesDbContextFactory : IDesignTimeDbContextFactory<CategoriesDbContext>
{
    public CategoriesDbContext CreateDbContext(string[] args)
    {
        var connectionString = Environment.GetEnvironmentVariable("BRAINTAB_POSTGRESQL");
        var options = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(connectionString)
            .Options;

        return new CategoriesDbContext(options);
    }
}
