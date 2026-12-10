FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/BrainTab.Scattegories.Api/*.csproj ./BrainTab.Scattegories.Api/
COPY src/BrainTab.Scattegories.Application/*.csproj ./BrainTab.Scattegories.Application/
COPY src/BrainTab.Scattegories.Domain/*.csproj ./BrainTab.Scattegories.Domain/
COPY src/BrainTab.Scattegories.Infrastructure/*.csproj ./BrainTab.Scattegories.Infrastructure/
RUN dotnet restore BrainTab.Scattegories.Api/BrainTab.Scattegories.Api.csproj
COPY src/BrainTab.Scattegories.Api/ ./BrainTab.Scattegories.Api/
COPY src/BrainTab.Scattegories.Application/ ./BrainTab.Scattegories.Application/
COPY src/BrainTab.Scattegories.Domain/ ./BrainTab.Scattegories.Domain/
COPY src/BrainTab.Scattegories.Infrastructure/ ./BrainTab.Scattegories.Infrastructure/
RUN dotnet publish BrainTab.Scattegories.Api/BrainTab.Scattegories.Api.csproj -c Release --no-restore -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_HTTP_PORTS=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BrainTab.Scattegories.Api.dll"]
