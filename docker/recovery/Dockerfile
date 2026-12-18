FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /work
COPY src/ src/
COPY docker/recovery/ docker/recovery/
RUN dotnet publish docker/recovery/Recovery.csproj -c Release -o /probe

FROM mcr.microsoft.com/dotnet/runtime:10.0
WORKDIR /probe
COPY --from=build /probe .
USER $APP_UID
ENTRYPOINT ["dotnet", "Recovery.dll"]
