using System.Net.WebSockets;
using System.Text.Json.Serialization;
using Task6.Services;

var builder = WebApplication.CreateBuilder(args);

var renderPort = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrWhiteSpace(renderPort))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{renderPort}");
}

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});

builder.Services.AddSingleton<BoardStore>();
builder.Services.AddSingleton<BoardSocketHandler>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(20)
});

app.MapGet("/api/boards", async (string? nickname, BoardStore store) =>
{
    var boards = await store.GetSummariesAsync(nickname ?? string.Empty);
    return Results.Ok(boards);
});

app.MapPost("/api/boards", async (CreateBoardRequest request, BoardStore store, BoardSocketHandler socketHandler) =>
{
    if (string.IsNullOrWhiteSpace(request.Nickname))
    {
        return Results.BadRequest(new { message = "Pick a nickname before creating a board." });
    }

    var board = await store.CreateBoardAsync(request.Name, request.Nickname);
    await socketHandler.BroadcastCatalogAsync(CancellationToken.None);
    return Results.Created($"/api/boards/{board.Id}", board.ToSummary(request.Nickname));
});

app.MapGet("/api/boards/{id}", async (string id, string? nickname, BoardStore store) =>
{
    var board = await store.GetBoardAsync(id, nickname ?? string.Empty);
    return board is null ? Results.NotFound() : Results.Ok(board);
});

app.Map("/ws/boards", async (HttpContext context, BoardSocketHandler socketHandler) =>
{
    if (!context.WebSockets.IsWebSocketRequest)
    {
        context.Response.StatusCode = StatusCodes.Status400BadRequest;
        return;
    }

    using var socket = await context.WebSockets.AcceptWebSocketAsync();
    await socketHandler.HandleAsync(socket, context.RequestAborted);
});

app.MapFallbackToFile("index.html");

app.Run();

public sealed record CreateBoardRequest(string Name, string Nickname);
