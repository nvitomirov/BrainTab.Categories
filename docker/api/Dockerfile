FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY release-manifest.json /release-manifest.json
COPY src/Directory.Build.props src/VERSION.backend ./
COPY src/BrainTab.Categories.Api/*.csproj ./BrainTab.Categories.Api/
COPY src/BrainTab.Categories.Application/*.csproj ./BrainTab.Categories.Application/
COPY src/BrainTab.Categories.Domain/*.csproj ./BrainTab.Categories.Domain/
COPY src/BrainTab.Categories.Infrastructure/*.csproj ./BrainTab.Categories.Infrastructure/
RUN dotnet restore BrainTab.Categories.Api/BrainTab.Categories.Api.csproj
COPY src/BrainTab.Categories.Api/ ./BrainTab.Categories.Api/
COPY src/BrainTab.Categories.Application/ ./BrainTab.Categories.Application/
COPY src/BrainTab.Categories.Domain/ ./BrainTab.Categories.Domain/
COPY src/BrainTab.Categories.Infrastructure/ ./BrainTab.Categories.Infrastructure/
RUN dotnet publish BrainTab.Categories.Api/BrainTab.Categories.Api.csproj -c Release --no-restore -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_HTTP_PORTS=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BrainTab.Categories.Api.dll"]
