namespace Task6.Models;

public sealed class Board
{
    public string Id { get; set; } = BoardIds.New("board");
    public string Name { get; set; } = "Untitled board";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string? ThumbnailDataUrl { get; set; }
    public List<BoardPage> Pages { get; set; } = [];
    public Dictionary<string, BoardMember> Members { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public BoardSummary ToSummary(string nickname)
    {
        var firstPage = Pages.OrderBy(page => page.Index).FirstOrDefault();

        return new BoardSummary
        {
            Id = Id,
            Name = Name,
            CreatedBy = CreatedBy,
            CreatedAt = CreatedAt,
            UpdatedAt = UpdatedAt,
            PageCount = Pages.Count,
            ElementCount = Pages.Sum(page => page.Elements.Count),
            ThumbnailDataUrl = ThumbnailDataUrl ?? firstPage?.ThumbnailDataUrl,
            Role = GetRole(nickname),
        };
    }

    public BoardRole GetRole(string nickname)
    {
        if (!string.IsNullOrWhiteSpace(nickname) && Members.TryGetValue(nickname.Trim(), out var member))
        {
            return member.Role;
        }

        return BoardRole.Editor;
    }
}

public sealed class BoardSummary
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int PageCount { get; set; }
    public int ElementCount { get; set; }
    public string? ThumbnailDataUrl { get; set; }
    public BoardRole Role { get; set; } = BoardRole.Editor;
}

public sealed class BoardPage
{
    public string Id { get; set; } = BoardIds.New("page");
    public int Index { get; set; }
    public string Title { get; set; } = "Page";
    public string? ThumbnailDataUrl { get; set; }
    public List<DrawingElement> Elements { get; set; } = [];
}

public sealed class DrawingElement
{
    public string Id { get; set; } = BoardIds.New("el");
    public string Type { get; set; } = "pen";
    public string Color { get; set; } = "#10231f";
    public string FillColor { get; set; } = "transparent";
    public double StrokeWidth { get; set; } = 4;
    public double Opacity { get; set; } = 1;
    public List<DrawingPoint> Points { get; set; } = [];
    public double X { get; set; }
    public double Y { get; set; }
    public double Width { get; set; }
    public double Height { get; set; }
    public string? Text { get; set; }
    public double FontSize { get; set; } = 34;
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class DrawingPoint
{
    public double X { get; set; }
    public double Y { get; set; }
}

public sealed class BoardMember
{
    public string Nickname { get; set; } = "";
    public BoardRole Role { get; set; } = BoardRole.Editor;
    public DateTimeOffset JoinedAt { get; set; } = DateTimeOffset.UtcNow;
}

public enum BoardRole
{
    Viewer,
    Editor,
    Curator,
    Owner
}

public static class BoardIds
{
    public static string New(string prefix) => $"{prefix}_{Guid.NewGuid():N}";
}
