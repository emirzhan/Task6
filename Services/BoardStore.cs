using System.Text.Json;
using System.Text.Json.Serialization;
using Task6.Models;

namespace Task6.Services;

public sealed class BoardStore
{
    private readonly string _storePath;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly JsonSerializerOptions _jsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    private List<Board> _boards = [];

    public BoardStore(IWebHostEnvironment environment)
    {
        _storePath = Path.Combine(environment.ContentRootPath, "Data", "boards.json");
        Directory.CreateDirectory(Path.GetDirectoryName(_storePath)!);
        Load();
    }

    public async Task<IReadOnlyList<BoardSummary>> GetSummariesAsync(string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            return _boards
                .OrderByDescending(board => board.UpdatedAt)
                .Select(board => board.ToSummary(nickname))
                .ToList();
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> GetBoardAsync(string boardId, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            if (board is null)
            {
                return null;
            }

            RegisterMember(board, nickname);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board> CreateBoardAsync(string name, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var trimmedNickname = CleanNickname(nickname);
            var board = new Board
            {
                Name = CleanBoardName(name),
                CreatedBy = trimmedNickname,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow,
                Pages =
                [
                    new BoardPage
                    {
                        Index = 1,
                        Title = "Page 1"
                    }
                ],
                Members = new Dictionary<string, BoardMember>(StringComparer.OrdinalIgnoreCase)
                {
                    [trimmedNickname] = new()
                    {
                        Nickname = trimmedNickname,
                        Role = BoardRole.Owner
                    }
                }
            };

            _boards.Add(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> AddElementAsync(string boardId, string pageId, DrawingElement element, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            var page = board?.Pages.FirstOrDefault(item => item.Id == pageId);
            if (board is null || page is null || !CanDraw(board, nickname))
            {
                return null;
            }

            RegisterMember(board, nickname);
            element.Id = string.IsNullOrWhiteSpace(element.Id) ? BoardIds.New("el") : element.Id;
            element.CreatedBy = CleanNickname(nickname);
            element.CreatedAt = DateTimeOffset.UtcNow;
            page.Elements.Add(element);
            Touch(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> RemoveElementAsync(string boardId, string pageId, string elementId, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            var page = board?.Pages.FirstOrDefault(item => item.Id == pageId);
            if (board is null || page is null || !CanDraw(board, nickname))
            {
                return null;
            }

            var removed = page.Elements.RemoveAll(item => item.Id == elementId) > 0;
            if (!removed)
            {
                return Clone(board);
            }

            Touch(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(Board? Board, BoardPage? Page)> AddPageAsync(string boardId, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            if (board is null || !CanManagePages(board, nickname))
            {
                return (null, null);
            }

            var nextIndex = board.Pages.Count == 0 ? 1 : board.Pages.Max(page => page.Index) + 1;
            var page = new BoardPage
            {
                Index = nextIndex,
                Title = $"Page {nextIndex}"
            };

            board.Pages.Add(page);
            Touch(board);
            await SaveUnsafeAsync();
            return (Clone(board), Clone(page));
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> RemovePageAsync(string boardId, string pageId, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            if (board is null || !CanManagePages(board, nickname) || board.Pages.Count <= 1)
            {
                return null;
            }

            var removed = board.Pages.RemoveAll(page => page.Id == pageId) > 0;
            if (!removed)
            {
                return Clone(board);
            }

            var index = 1;
            foreach (var page in board.Pages.OrderBy(page => page.Index))
            {
                page.Index = index++;
                page.Title = $"Page {page.Index}";
            }

            Touch(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> UpdateThumbnailAsync(string boardId, string pageId, string thumbnailDataUrl, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            var page = board?.Pages.FirstOrDefault(item => item.Id == pageId);
            if (board is null || page is null || !CanDraw(board, nickname))
            {
                return null;
            }

            page.ThumbnailDataUrl = thumbnailDataUrl;
            board.ThumbnailDataUrl = board.Pages.OrderBy(item => item.Index).FirstOrDefault(item => !string.IsNullOrWhiteSpace(item.ThumbnailDataUrl))?.ThumbnailDataUrl;
            Touch(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<Board?> UpdateMemberRoleAsync(string boardId, string targetNickname, BoardRole role, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            if (board is null || !CanManagePermissions(board, nickname))
            {
                return null;
            }

            var cleanTarget = CleanNickname(targetNickname);
            if (string.Equals(board.CreatedBy, cleanTarget, StringComparison.OrdinalIgnoreCase))
            {
                role = BoardRole.Owner;
            }

            board.Members[cleanTarget] = new BoardMember
            {
                Nickname = cleanTarget,
                Role = role,
                JoinedAt = board.Members.TryGetValue(cleanTarget, out var existing) ? existing.JoinedAt : DateTimeOffset.UtcNow
            };
            Touch(board);
            await SaveUnsafeAsync();
            return Clone(board);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task RegisterMemberAsync(string boardId, string nickname)
    {
        await _gate.WaitAsync();
        try
        {
            var board = FindBoard(boardId);
            if (board is null)
            {
                return;
            }

            RegisterMember(board, nickname);
            await SaveUnsafeAsync();
        }
        finally
        {
            _gate.Release();
        }
    }

    public static bool CanDraw(Board board, string nickname) => board.GetRole(nickname) is BoardRole.Editor or BoardRole.Curator or BoardRole.Owner;

    public static bool CanManagePages(Board board, string nickname) => board.GetRole(nickname) is BoardRole.Curator or BoardRole.Owner;

    public static bool CanManagePermissions(Board board, string nickname) => board.GetRole(nickname) == BoardRole.Owner;

    private static string CleanNickname(string nickname)
    {
        var clean = string.Join(" ", (nickname ?? string.Empty).Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return string.IsNullOrWhiteSpace(clean) ? "Guest" : clean[..Math.Min(clean.Length, 32)];
    }

    private static string CleanBoardName(string name)
    {
        var clean = string.Join(" ", (name ?? string.Empty).Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return string.IsNullOrWhiteSpace(clean) ? "Untitled board" : clean[..Math.Min(clean.Length, 80)];
    }

    private void RegisterMember(Board board, string nickname)
    {
        var cleanNickname = CleanNickname(nickname);
        if (board.Members.ContainsKey(cleanNickname))
        {
            return;
        }

        board.Members[cleanNickname] = new BoardMember
        {
            Nickname = cleanNickname,
            Role = string.Equals(board.CreatedBy, cleanNickname, StringComparison.OrdinalIgnoreCase) ? BoardRole.Owner : BoardRole.Editor
        };
    }

    private Board? FindBoard(string boardId) => _boards.FirstOrDefault(board => board.Id == boardId);

    private static void Touch(Board board) => board.UpdatedAt = DateTimeOffset.UtcNow;

    private void Load()
    {
        if (!File.Exists(_storePath))
        {
            return;
        }

        try
        {
            var json = File.ReadAllText(_storePath);
            _boards = JsonSerializer.Deserialize<List<Board>>(json, _jsonOptions) ?? [];
            foreach (var board in _boards)
            {
                board.Members = new Dictionary<string, BoardMember>(board.Members, StringComparer.OrdinalIgnoreCase);
            }
        }
        catch
        {
            _boards = [];
        }
    }

    private async Task SaveUnsafeAsync()
    {
        var tempPath = $"{_storePath}.tmp";
        await File.WriteAllTextAsync(tempPath, JsonSerializer.Serialize(_boards, _jsonOptions));
        File.Copy(tempPath, _storePath, overwrite: true);
        File.Delete(tempPath);
    }

    private Board Clone(Board board) => JsonSerializer.Deserialize<Board>(JsonSerializer.Serialize(board, _jsonOptions), _jsonOptions)!;

    private BoardPage Clone(BoardPage page) => JsonSerializer.Deserialize<BoardPage>(JsonSerializer.Serialize(page, _jsonOptions), _jsonOptions)!;
}
