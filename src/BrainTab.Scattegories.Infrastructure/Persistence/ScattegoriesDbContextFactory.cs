using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace BrainTab.Scattegories.Infrastructure.Persistence;

public sealed class ScattegoriesDbContextFactory : IDesignTimeDbContextFactory<ScattegoriesDbContext>
{
    public ScattegoriesDbContext CreateDbContext(string[] args)
    {
        var connectionString = Environment.GetEnvironmentVariable("BRAINTAB_POSTGRESQL");
        var options = new DbContextOptionsBuilder<ScattegoriesDbContext>()
            .UseNpgsql(connectionString)
            .Options;

        return new ScattegoriesDbContext(options);
    }
}
