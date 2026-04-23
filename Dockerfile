FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY Task6.csproj ./
RUN dotnet restore ./Task6.csproj

COPY . ./
RUN dotnet publish ./Task6.csproj -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS final
WORKDIR /app

ENV ASPNETCORE_ENVIRONMENT=Production
EXPOSE 10000

COPY --from=build /app/publish ./
ENTRYPOINT ["dotnet", "Task6.dll"]
