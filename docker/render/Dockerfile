FROM node:24-alpine AS web-build
WORKDIR /web
COPY src/BrainTab.Categories.Web/package.json src/BrainTab.Categories.Web/package-lock.json ./
COPY release-manifest.json /release-manifest.json
RUN npm ci
COPY src/BrainTab.Categories.Web/ ./
ARG RENDER_GIT_COMMIT=unknown
ARG BUILD_REVISION=${RENDER_GIT_COMMIT}
ENV VITE_BUILD_REVISION=${BUILD_REVISION}
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api-build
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
ARG RENDER_GIT_COMMIT=unknown
ARG BUILD_REVISION=${RENDER_GIT_COMMIT}
RUN dotnet publish BrainTab.Categories.Api/BrainTab.Categories.Api.csproj -c Release --no-restore -o /app/publish -p:SourceRevisionId=${BUILD_REVISION}

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=api-build /app/publish .
COPY --from=web-build /web/dist ./wwwroot
ARG RENDER_GIT_COMMIT=unknown
ARG BUILD_REVISION=${RENDER_GIT_COMMIT}
ENV BRAINTAB_BUILD_REVISION=${BUILD_REVISION} \
    ASPNETCORE_HTTP_PORTS=8080 \
    ASPNETCORE_ENVIRONMENT=Production \
    Deployment__RequireDatabase=true
ADD --checksum=sha256:700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7 --chmod=0444 https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt /app/supabase-ca.crt
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BrainTab.Categories.Api.dll"]
