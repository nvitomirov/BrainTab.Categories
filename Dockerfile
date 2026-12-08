FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/BrainTab.Scattegories.Api/*.csproj ./BrainTab.Scattegories.Api/
RUN dotnet restore BrainTab.Scattegories.Api/BrainTab.Scattegories.Api.csproj
COPY src/BrainTab.Scattegories.Api/ ./BrainTab.Scattegories.Api/
RUN dotnet publish BrainTab.Scattegories.Api/BrainTab.Scattegories.Api.csproj -c Release --no-restore -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_HTTP_PORTS=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BrainTab.Scattegories.Api.dll"]
