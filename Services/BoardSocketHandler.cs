using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Task6.Models;

namespace Task6.Services;

public sealed class BoardSocketHandler
{
    private readonly BoardStore _store;
    private readonly ConcurrentDictionary<string, ClientConnection> _clients = new();
    private readonly JsonSerializerOptions _jsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    public BoardSocketHandler(BoardStore store)
    {
        _store = store;
    }

    public async Task HandleAsync(WebSocket socket, CancellationToken cancellationToken)
    {
        var client = new ClientConnection(BoardIds.New("socket"), socket);
        _clients[client.Id] = client;

        try
        {
            await ReceiveLoopAsync(client, cancellationToken);
        }
        finally
        {
            _clients.TryRemove(client.Id, out _);
            if (!string.IsNullOrWhiteSpace(client.BoardId))
            {
                await BroadcastPresenceAsync(client.BoardId, cancellationToken);
            }

            if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closed", cancellationToken);
            }
        }
    }

    private async Task ReceiveLoopAsync(ClientConnection client, CancellationToken cancellationToken)
    {
        var buffer = new byte[64 * 1024];

        while (client.Socket.State == WebSocketState.Open && !cancellationToken.IsCancellationRequested)
        {
            using var message = new MemoryStream();
            WebSocketReceiveResult result;

            do
            {
                result = await client.Socket.ReceiveAsync(buffer, cancellationToken);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    return;
                }

                message.Write(buffer, 0, result.Count);
            }
            while (!result.EndOfMessage);

            var json = Encoding.UTF8.GetString(message.ToArray());
            await DispatchAsync(client, json, cancellationToken);
        }
    }

    private async Task DispatchAsync(ClientConnection client, string json, CancellationToken cancellationToken)
    {
        SocketEnvelope? envelope;
        try
        {
            envelope = JsonSerializer.Deserialize<SocketEnvelope>(json, _jsonOptions);
        }
        catch
        {
            await SendAsync(client, "error", new { message = "The realtime message could not be read." }, cancellationToken);
            return;
        }

        if (envelope is null || string.IsNullOrWhiteSpace(envelope.Type))
        {
            return;
        }

        var payload = envelope.Payload;
        switch (envelope.Type)
        {
            case "joinLobby":
                await JoinLobbyAsync(client, payload, cancellationToken);
                break;
            case "joinBoard":
                await JoinBoardAsync(client, payload, cancellationToken);
                break;
            case "addElement":
                await AddElementAsync(client, payload, cancellationToken);
                break;
            case "removeElement":
                await RemoveElementAsync(client, payload, cancellationToken);
                break;
            case "addPage":
                await AddPageAsync(client, payload, cancellationToken);
                break;
            case "removePage":
                await RemovePageAsync(client, payload, cancellationToken);
                break;
            case "saveThumbnail":
                await SaveThumbnailAsync(client, payload, cancellationToken);
                break;
            case "updateMemberRole":
                await UpdateMemberRoleAsync(client, payload, cancellationToken);
                break;
        }
    }

    private async Task JoinLobbyAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        client.Nickname = payload.GetString("nickname") ?? client.Nickname;
        client.IsInLobby = true;
        await SendCatalogAsync(client, cancellationToken);
    }

    private async Task JoinBoardAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId");
        var nickname = payload.GetString("nickname") ?? client.Nickname;
        if (string.IsNullOrWhiteSpace(boardId))
        {
            await SendAsync(client, "error", new { message = "Board id is missing." }, cancellationToken);
            return;
        }

        client.BoardId = boardId;
        client.Nickname = nickname;
        await _store.RegisterMemberAsync(boardId, nickname);
        var board = await _store.GetBoardAsync(boardId, nickname);
        if (board is null)
        {
            await SendAsync(client, "error", new { message = "This board no longer exists." }, cancellationToken);
            return;
        }

        await SendAsync(client, "boardState", new { board }, cancellationToken);
        await BroadcastPresenceAsync(boardId, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task AddElementAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        var pageId = payload.GetString("pageId");
        var element = payload.GetPropertyValue<DrawingElement>("element", _jsonOptions);
        if (string.IsNullOrWhiteSpace(boardId) || string.IsNullOrWhiteSpace(pageId) || element is null)
        {
            return;
        }

        var board = await _store.AddElementAsync(boardId, pageId, element, client.Nickname);
        if (board is null)
        {
            await SendAsync(client, "error", new { message = "You have view-only access on this board." }, cancellationToken);
            return;
        }

        await BroadcastBoardAsync(boardId, "elementAdded", new { boardId, pageId, element }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task RemoveElementAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        var pageId = payload.GetString("pageId");
        var elementId = payload.GetString("elementId");
        if (string.IsNullOrWhiteSpace(boardId) || string.IsNullOrWhiteSpace(pageId) || string.IsNullOrWhiteSpace(elementId))
        {
            return;
        }

        var board = await _store.RemoveElementAsync(boardId, pageId, elementId, client.Nickname);
        if (board is null)
        {
            await SendAsync(client, "error", new { message = "Only editors can erase elements." }, cancellationToken);
            return;
        }

        await BroadcastBoardAsync(boardId, "elementRemoved", new { boardId, pageId, elementId }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task AddPageAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        if (string.IsNullOrWhiteSpace(boardId))
        {
            return;
        }

        var (board, page) = await _store.AddPageAsync(boardId, client.Nickname);
        if (board is null || page is null)
        {
            await SendAsync(client, "error", new { message = "Only curators and owners can add pages." }, cancellationToken);
            return;
        }

        await BroadcastBoardAsync(boardId, "pageAdded", new { board, page }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task RemovePageAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        var pageId = payload.GetString("pageId");
        if (string.IsNullOrWhiteSpace(boardId) || string.IsNullOrWhiteSpace(pageId))
        {
            return;
        }

        var board = await _store.RemovePageAsync(boardId, pageId, client.Nickname);
        if (board is null)
        {
            await SendAsync(client, "error", new { message = "Only curators and owners can remove pages, and one page must remain." }, cancellationToken);
            return;
        }

        await BroadcastBoardAsync(boardId, "pageRemoved", new { board, pageId }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task SaveThumbnailAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        var pageId = payload.GetString("pageId");
        var thumbnailDataUrl = payload.GetString("thumbnailDataUrl");
        if (string.IsNullOrWhiteSpace(boardId) || string.IsNullOrWhiteSpace(pageId) || string.IsNullOrWhiteSpace(thumbnailDataUrl))
        {
            return;
        }

        var board = await _store.UpdateThumbnailAsync(boardId, pageId, thumbnailDataUrl, client.Nickname);
        if (board is null)
        {
            return;
        }

        await BroadcastBoardAsync(boardId, "thumbnailUpdated", new { boardId, pageId, thumbnailDataUrl, boardThumbnail = board.ThumbnailDataUrl }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task UpdateMemberRoleAsync(ClientConnection client, JsonElement payload, CancellationToken cancellationToken)
    {
        var boardId = payload.GetString("boardId") ?? client.BoardId;
        var targetNickname = payload.GetString("targetNickname");
        var roleText = payload.GetString("role");
        if (string.IsNullOrWhiteSpace(boardId) || string.IsNullOrWhiteSpace(targetNickname) || !Enum.TryParse<BoardRole>(roleText, ignoreCase: true, out var role))
        {
            return;
        }

        var board = await _store.UpdateMemberRoleAsync(boardId, targetNickname, role, client.Nickname);
        if (board is null)
        {
            await SendAsync(client, "error", new { message = "Only the board owner can manage permissions." }, cancellationToken);
            return;
        }

        await BroadcastBoardAsync(boardId, "permissionsUpdated", new { board }, cancellationToken);
        await BroadcastCatalogAsync(cancellationToken);
    }

    private async Task SendCatalogAsync(ClientConnection client, CancellationToken cancellationToken)
    {
        var boards = await _store.GetSummariesAsync(client.Nickname);
        await SendAsync(client, "catalogChanged", new { boards }, cancellationToken);
    }

    public async Task BroadcastCatalogAsync(CancellationToken cancellationToken)
    {
        var lobbyClients = _clients.Values.Where(client => client.IsInLobby).ToList();
        foreach (var client in lobbyClients)
        {
            await SendCatalogAsync(client, cancellationToken);
        }
    }

    private async Task BroadcastPresenceAsync(string? boardId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(boardId))
        {
            return;
        }

        var users = _clients.Values
            .Where(client => string.Equals(client.BoardId, boardId, StringComparison.OrdinalIgnoreCase))
            .Select(client => client.Nickname)
            .Where(nickname => !string.IsNullOrWhiteSpace(nickname))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(nickname => nickname)
            .ToList();

        await BroadcastBoardAsync(boardId, "presenceChanged", new { boardId, users }, cancellationToken);
    }

    private async Task BroadcastBoardAsync(string boardId, string type, object payload, CancellationToken cancellationToken)
    {
        var recipients = _clients.Values
            .Where(client => string.Equals(client.BoardId, boardId, StringComparison.OrdinalIgnoreCase))
            .ToList();

        foreach (var recipient in recipients)
        {
            await SendAsync(recipient, type, payload, cancellationToken);
        }
    }

    private async Task SendAsync(ClientConnection client, string type, object payload, CancellationToken cancellationToken)
    {
        if (client.Socket.State != WebSocketState.Open)
        {
            return;
        }

        var json = JsonSerializer.Serialize(new SocketEnvelope(type, JsonSerializer.SerializeToElement(payload, _jsonOptions)), _jsonOptions);
        var bytes = Encoding.UTF8.GetBytes(json);
        await client.SendGate.WaitAsync(cancellationToken);
        try
        {
            await client.Socket.SendAsync(bytes, WebSocketMessageType.Text, true, cancellationToken);
        }
        finally
        {
            client.SendGate.Release();
        }
    }

    private sealed class ClientConnection
    {
        public ClientConnection(string id, WebSocket socket)
        {
            Id = id;
            Socket = socket;
        }

        public string Id { get; }
        public WebSocket Socket { get; }
        public SemaphoreSlim SendGate { get; } = new(1, 1);
        public string Nickname { get; set; } = "Guest";
        public string? BoardId { get; set; }
        public bool IsInLobby { get; set; }
    }

    private sealed record SocketEnvelope(string Type, JsonElement Payload);
}

public static class JsonElementExtensions
{
    public static string? GetString(this JsonElement element, string propertyName)
    {
        return element.ValueKind == JsonValueKind.Object && element.TryGetProperty(propertyName, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
    }

    public static T? GetPropertyValue<T>(this JsonElement element, string propertyName, JsonSerializerOptions options)
    {
        if (element.ValueKind != JsonValueKind.Object || !element.TryGetProperty(propertyName, out var value))
        {
            return default;
        }

        return value.Deserialize<T>(options);
    }
}
