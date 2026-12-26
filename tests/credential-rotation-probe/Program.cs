using System.Security.Authentication;
using Npgsql;

static string Required(string key) =>
    Environment.GetEnvironmentVariable(key) ?? throw new InvalidOperationException("Missing rehearsal configuration");

try
{
    var role = Required("DEP09_ROLE");
    var builder = new NpgsqlConnectionStringBuilder
    {
        Host = Required("DEP09_HOST"),
        Database = "postgres",
        Username = role,
        Password = Required("DEP09_PASSWORD"),
        SslMode = SslMode.VerifyFull,
        RootCertificate = Required("DEP09_CA"),
        Pooling = false,
        Timeout = 5,
        CommandTimeout = 5
    };
    await using var connection = new NpgsqlConnection(builder.ConnectionString);
    await connection.OpenAsync();
    await using (var transaction = await connection.BeginTransactionAsync())
    {
        await using var read = new NpgsqlCommand("SELECT payload FROM public.rotation_probe", connection, transaction);
        if (await read.ExecuteScalarAsync() is not string result || result != "synthetic retained result") return 1;
        await using var write = new NpgsqlCommand("UPDATE public.rotation_probe SET payload = 'synthetic check'", connection, transaction);
        if (await write.ExecuteNonQueryAsync() != 1) return 1;
        await using var history = new NpgsqlCommand("SELECT \"MigrationId\" FROM public.\"__EFMigrationsHistory\"", connection, transaction);
        if (await history.ExecuteScalarAsync() is not string migration || migration != "synthetic-migration") return 1;
        await transaction.RollbackAsync();
    }
    if (role == "categories_app")
    {
        foreach (var statement in new[]
        {
            "DELETE FROM public.\"__EFMigrationsHistory\" WHERE false",
            "CREATE TABLE public.dep09_forbidden_probe(id integer)"
        })
        {
            try
            {
                await using var transaction = await connection.BeginTransactionAsync();
                await using var forbidden = new NpgsqlCommand(statement, connection, transaction);
                await forbidden.ExecuteNonQueryAsync();
                await transaction.RollbackAsync();
                return 1;
            }
            catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.InsufficientPrivilege) { }
        }
    }
    return 0;
}
catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.InvalidPassword)
{
    return 10;
}
catch (NpgsqlException error) when (ContainsAuthenticationException(error))
{
    return 11;
}
catch (AuthenticationException)
{
    return 11;
}
catch
{
    // The probe never emits connection strings, cert paths, or credentials.
    Console.Error.WriteLine("Unexpected disposable Npgsql probe failure");
    return 1;
}

static bool ContainsAuthenticationException(Exception? error)
{
    for (; error is not null; error = error.InnerException)
        if (error is AuthenticationException) return true;
    return false;
}
