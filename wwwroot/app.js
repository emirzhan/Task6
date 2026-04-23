const BOARD_WIDTH = 2400;
const BOARD_HEIGHT = 1500;
const ZOOM_MIN = 0.28;
const ZOOM_MAX = 1.8;

const state = {
    nickname: localStorage.getItem("museboard.nickname") || "",
    boards: [],
    currentBoard: null,
    activePageId: null,
    ws: null,
    reconnectTimer: null,
    reconnectAttempt: 0,
    onlineUsers: [],
    tool: "pen",
    strokeColor: "#10231f",
    fillColor: "#f7bd5b",
    strokeWidth: 5,
    zoom: 0.72,
    isDrawing: false,
    draftElement: null,
    thumbnailTimer: null,
    search: "",
    pendingLocalPageAdd: false
};

const dom = {
    lobbyView: document.querySelector("#lobbyView"),
    boardView: document.querySelector("#boardView"),
    nicknameDialog: document.querySelector("#nicknameDialog"),
    nicknameForm: document.querySelector("#nicknameForm"),
    nicknameInput: document.querySelector("#nicknameInput"),
    nicknameLabel: document.querySelector("#nicknameLabel"),
    changeNicknameButton: document.querySelector("#changeNicknameButton"),
    homeButton: document.querySelector("#homeButton"),
    createBoardForm: document.querySelector("#createBoardForm"),
    boardNameInput: document.querySelector("#boardNameInput"),
    boardSearchInput: document.querySelector("#boardSearchInput"),
    boardsGrid: document.querySelector("#boardsGrid"),
    backToLobbyButton: document.querySelector("#backToLobbyButton"),
    activeBoardTitle: document.querySelector("#activeBoardTitle"),
    activeBoardMeta: document.querySelector("#activeBoardMeta"),
    pagesList: document.querySelector("#pagesList"),
    addPageButton: document.querySelector("#addPageButton"),
    boardCanvas: document.querySelector("#boardCanvas"),
    canvasViewport: document.querySelector("#canvasViewport"),
    strokeColorInput: document.querySelector("#strokeColorInput"),
    fillColorInput: document.querySelector("#fillColorInput"),
    strokeWidthInput: document.querySelector("#strokeWidthInput"),
    zoomOutButton: document.querySelector("#zoomOutButton"),
    zoomInButton: document.querySelector("#zoomInButton"),
    zoomLabel: document.querySelector("#zoomLabel"),
    exportButton: document.querySelector("#exportButton"),
    permissionsButton: document.querySelector("#permissionsButton"),
    permissionsPanel: document.querySelector("#permissionsPanel"),
    closePermissionsButton: document.querySelector("#closePermissionsButton"),
    membersList: document.querySelector("#membersList"),
    permissionForm: document.querySelector("#permissionForm"),
    permissionNicknameInput: document.querySelector("#permissionNicknameInput"),
    permissionRoleInput: document.querySelector("#permissionRoleInput"),
    presenceList: document.querySelector("#presenceList"),
    statusLabel: document.querySelector("#statusLabel"),
    toastHost: document.querySelector("#toastHost")
};

const ctx = dom.boardCanvas.getContext("2d");

function init() {
    bindEvents();
    updateNicknameUI();
    setZoom(state.zoom);
    connectSocket();
    fetchBoards();

    if (!state.nickname) {
        openNicknameDialog();
    }
}

function bindEvents() {
    dom.nicknameForm.addEventListener("submit", saveNickname);
    dom.changeNicknameButton.addEventListener("click", openNicknameDialog);
    dom.homeButton.addEventListener("click", showLobby);
    dom.backToLobbyButton.addEventListener("click", showLobby);
    dom.createBoardForm.addEventListener("submit", createBoard);
    dom.boardSearchInput.addEventListener("input", event => {
        state.search = event.target.value.trim().toLowerCase();
        renderBoards();
    });

    document.querySelectorAll(".tool-button").forEach(button => {
        button.addEventListener("click", () => setTool(button.dataset.tool));
    });

    dom.strokeColorInput.addEventListener("input", event => {
        state.strokeColor = event.target.value;
    });

    dom.fillColorInput.addEventListener("input", event => {
        state.fillColor = event.target.value;
    });

    dom.strokeWidthInput.addEventListener("input", event => {
        state.strokeWidth = Number(event.target.value);
    });

    dom.zoomOutButton.addEventListener("click", () => setZoom(state.zoom - 0.12));
    dom.zoomInButton.addEventListener("click", () => setZoom(state.zoom + 0.12));
    dom.addPageButton.addEventListener("click", addPage);
    dom.exportButton.addEventListener("click", exportJpeg);
    dom.permissionsButton.addEventListener("click", () => dom.permissionsPanel.classList.remove("hidden"));
    dom.closePermissionsButton.addEventListener("click", () => dom.permissionsPanel.classList.add("hidden"));
    dom.permissionForm.addEventListener("submit", updateMemberRole);

    dom.boardCanvas.addEventListener("pointerdown", pointerDown);
    dom.boardCanvas.addEventListener("pointermove", pointerMove);
    dom.boardCanvas.addEventListener("pointerup", pointerUp);
    dom.boardCanvas.addEventListener("pointercancel", cancelDraft);
    dom.boardCanvas.addEventListener("wheel", zoomWithWheel, { passive: false });
    window.addEventListener("resize", renderCanvas);
}

function updateNicknameUI() {
    const label = state.nickname || "Guest";
    dom.nicknameLabel.textContent = label;
    dom.nicknameInput.value = state.nickname;
}

function openNicknameDialog() {
    dom.nicknameInput.value = state.nickname;
    dom.nicknameDialog.showModal();
    setTimeout(() => dom.nicknameInput.focus(), 80);
}

function saveNickname(event) {
    event.preventDefault();
    const nickname = dom.nicknameInput.value.trim().replace(/\s+/g, " ").slice(0, 32);
    if (!nickname) {
        return;
    }

    state.nickname = nickname;
    localStorage.setItem("museboard.nickname", nickname);
    updateNicknameUI();
    dom.nicknameDialog.close();
    send("joinLobby", { nickname });
    if (state.currentBoard) {
        send("joinBoard", { boardId: state.currentBoard.id, nickname });
    }
    fetchBoards();
}

function connectSocket() {
    if (state.ws && state.ws.readyState <= WebSocket.OPEN) {
        return;
    }

    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${location.host}/ws/boards`);
    state.ws = ws;
    setStatus("Connecting...");

    ws.addEventListener("open", () => {
        state.reconnectAttempt = 0;
        setStatus("Live");
        send("joinLobby", { nickname: state.nickname || "Guest" });
        if (state.currentBoard) {
            send("joinBoard", { boardId: state.currentBoard.id, nickname: state.nickname || "Guest" });
        }
    });

    ws.addEventListener("message", event => {
        const message = JSON.parse(event.data);
        handleRealtimeMessage(message.type, message.payload);
    });

    ws.addEventListener("close", () => {
        setStatus("Reconnecting...");
        scheduleReconnect();
    });

    ws.addEventListener("error", () => {
        setStatus("Realtime interrupted");
        ws.close();
    });
}

function scheduleReconnect() {
    clearTimeout(state.reconnectTimer);
    const delay = Math.min(7000, 700 + state.reconnectAttempt * 900);
    state.reconnectAttempt += 1;
    state.reconnectTimer = setTimeout(connectSocket, delay);
}

function send(type, payload = {}) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
        return false;
    }

    state.ws.send(JSON.stringify({ type, payload }));
    return true;
}

async function fetchBoards() {
    const response = await fetch(`/api/boards?nickname=${encodeURIComponent(state.nickname || "Guest")}`);
    if (!response.ok) {
        showToast("Could not load boards.");
        return;
    }

    state.boards = await response.json();
    renderBoards();
}

async function createBoard(event) {
    event.preventDefault();
    ensureNickname();
    const name = dom.boardNameInput.value.trim() || "Untitled board";
    const response = await fetch("/api/boards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, nickname: state.nickname || "Guest" })
    });

    if (!response.ok) {
        showToast("Board creation failed.");
        return;
    }

    const summary = await response.json();
    dom.boardNameInput.value = "";
    await fetchBoards();
    openBoard(summary.id);
}

function renderBoards() {
    const boards = state.boards.filter(board => {
        const text = `${board.name} ${board.createdBy}`.toLowerCase();
        return !state.search || text.includes(state.search);
    });

    if (boards.length === 0) {
        dom.boardsGrid.innerHTML = `<div class="empty-state">No boards yet. Create the first studio wall and start sketching.</div>`;
        return;
    }

    dom.boardsGrid.innerHTML = boards.map(board => {
        const thumbnail = board.thumbnailDataUrl
            ? `<img src="${board.thumbnailDataUrl}" alt="">`
            : `<div class="empty-thumb">Fresh canvas</div>`;

        return `
            <button class="board-card" type="button" data-board-id="${escapeHtml(board.id)}">
                <div class="board-thumb">${thumbnail}</div>
                <h3>${escapeHtml(board.name)}</h3>
                <footer>
                    <span>${board.pageCount} page${board.pageCount === 1 ? "" : "s"} - ${board.elementCount} element${board.elementCount === 1 ? "" : "s"}</span>
                    <span class="role-chip">${escapeHtml(board.role)}</span>
                </footer>
                <footer>
                    <span>by ${escapeHtml(board.createdBy)}</span>
                    <span>${formatRelative(board.updatedAt)}</span>
                </footer>
            </button>
        `;
    }).join("");

    dom.boardsGrid.querySelectorAll(".board-card").forEach(card => {
        card.addEventListener("click", () => openBoard(card.dataset.boardId));
    });
}

async function openBoard(boardId) {
    ensureNickname();
    dom.lobbyView.classList.add("hidden");
    dom.boardView.classList.remove("hidden");
    dom.permissionsPanel.classList.add("hidden");
    setStatus("Opening...");

    const response = await fetch(`/api/boards/${encodeURIComponent(boardId)}?nickname=${encodeURIComponent(state.nickname || "Guest")}`);
    if (response.ok) {
        state.currentBoard = await response.json();
        state.activePageId = state.currentBoard.pages[0]?.id || null;
        renderStudio();
    }

    send("joinBoard", { boardId, nickname: state.nickname || "Guest" });
}

function showLobby() {
    dom.boardView.classList.add("hidden");
    dom.lobbyView.classList.remove("hidden");
    dom.permissionsPanel.classList.add("hidden");
    fetchBoards();
}

function handleRealtimeMessage(type, payload) {
    if (type === "catalogChanged") {
        state.boards = payload.boards || [];
        renderBoards();
        return;
    }

    if (type === "error") {
        showToast(payload.message || "Something went wrong.");
        return;
    }

    if (type === "boardState") {
        state.currentBoard = payload.board;
        if (!getActivePage()) {
            state.activePageId = state.currentBoard.pages[0]?.id || null;
        }
        renderStudio();
        setStatus("Live");
        return;
    }

    if (!state.currentBoard || payload.boardId && payload.boardId !== state.currentBoard.id) {
        return;
    }

    if (type === "elementAdded") {
        const page = state.currentBoard.pages.find(item => item.id === payload.pageId);
        if (page && !page.elements.some(item => item.id === payload.element.id)) {
            page.elements.push(payload.element);
            state.currentBoard.updatedAt = new Date().toISOString();
        }
        renderStudio();
        scheduleThumbnailSave();
        return;
    }

    if (type === "elementRemoved") {
        const page = state.currentBoard.pages.find(item => item.id === payload.pageId);
        if (page) {
            page.elements = page.elements.filter(item => item.id !== payload.elementId);
            state.currentBoard.updatedAt = new Date().toISOString();
        }
        renderStudio();
        scheduleThumbnailSave();
        return;
    }

    if (type === "pageAdded") {
        state.currentBoard = payload.board;
        if (state.pendingLocalPageAdd || !state.activePageId) {
            state.activePageId = payload.page.id;
        }
        state.pendingLocalPageAdd = false;
        renderStudio();
        return;
    }

    if (type === "pageRemoved") {
        state.currentBoard = payload.board;
        if (!getActivePage()) {
            state.activePageId = state.currentBoard.pages[0]?.id || null;
        }
        renderStudio();
        return;
    }

    if (type === "thumbnailUpdated") {
        const page = state.currentBoard.pages.find(item => item.id === payload.pageId);
        if (page) {
            page.thumbnailDataUrl = payload.thumbnailDataUrl;
        }
        state.currentBoard.thumbnailDataUrl = payload.boardThumbnail;
        renderPages();
        return;
    }

    if (type === "permissionsUpdated") {
        state.currentBoard = payload.board;
        renderStudio();
        return;
    }

    if (type === "presenceChanged") {
        state.onlineUsers = payload.users || [];
        renderPresence();
    }
}

function renderStudio() {
    if (!state.currentBoard) {
        return;
    }

    dom.activeBoardTitle.textContent = state.currentBoard.name;
    dom.activeBoardMeta.textContent = `${state.currentBoard.pages.length} pages - ${getMyRole()} access`;
    renderPages();
    renderPresence();
    renderMembers();
    renderCanvas();
    syncPermissionControls();
}

function renderPages() {
    if (!state.currentBoard) {
        dom.pagesList.innerHTML = "";
        return;
    }

    dom.pagesList.innerHTML = state.currentBoard.pages
        .sort((a, b) => a.index - b.index)
        .map(page => {
            const preview = page.thumbnailDataUrl
                ? `<img src="${page.thumbnailDataUrl}" alt="">`
                : "";
            const canRemove = canManagePages() && state.currentBoard.pages.length > 1;
            return `
                <button class="page-item ${page.id === state.activePageId ? "active" : ""}" type="button" data-page-id="${escapeHtml(page.id)}">
                    <div class="page-preview">${preview}</div>
                    <div class="page-actions">
                        <span>${escapeHtml(page.title)}</span>
                        ${canRemove ? `<button class="remove-page-button" type="button" data-remove-page-id="${escapeHtml(page.id)}">x</button>` : ""}
                    </div>
                </button>
            `;
        }).join("");

    dom.pagesList.querySelectorAll(".page-item").forEach(button => {
        button.addEventListener("click", event => {
            if (event.target.closest(".remove-page-button")) {
                return;
            }

            state.activePageId = button.dataset.pageId;
            renderStudio();
        });
    });

    dom.pagesList.querySelectorAll(".remove-page-button").forEach(button => {
        button.addEventListener("click", event => {
            event.stopPropagation();
            removePage(button.dataset.removePageId);
        });
    });

    dom.addPageButton.disabled = !canManagePages();
    dom.addPageButton.title = canManagePages() ? "Add page" : "Only curators and owners can add pages";
}

function renderPresence() {
    const users = state.onlineUsers.length > 0 ? state.onlineUsers : [state.nickname || "Guest"];
    dom.presenceList.innerHTML = users
        .slice(0, 8)
        .map(user => `<span class="presence-chip">${escapeHtml(initials(user))} ${escapeHtml(user)}</span>`)
        .join("");
}

function renderMembers() {
    if (!state.currentBoard) {
        dom.membersList.innerHTML = "";
        return;
    }

    const members = Object.values(state.currentBoard.members || {}).sort((a, b) => a.nickname.localeCompare(b.nickname));
    dom.membersList.innerHTML = members.map(member => `
        <div class="member-row">
            <div>
                <strong>${escapeHtml(member.nickname)}</strong>
                <small>${escapeHtml(member.nickname === state.currentBoard.createdBy ? "Creator" : "Collaborator")}</small>
            </div>
            <span class="role-chip">${escapeHtml(member.role)}</span>
        </div>
    `).join("");
}

function syncPermissionControls() {
    const allowed = canManagePermissions();
    dom.permissionForm.querySelectorAll("input, select, button").forEach(control => {
        control.disabled = !allowed;
    });
    dom.permissionsButton.title = allowed ? "Manage access" : "Only the owner can manage access";
}

function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll(".tool-button").forEach(button => {
        button.classList.toggle("active", button.dataset.tool === tool);
    });
    dom.boardCanvas.style.cursor = tool === "eraser" ? "not-allowed" : tool === "text" ? "text" : "crosshair";
}

function setZoom(value) {
    state.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value));
    dom.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    renderCanvas();
}

function zoomWithWheel(event) {
    if (!event.ctrlKey && !event.metaKey) {
        return;
    }

    event.preventDefault();
    setZoom(state.zoom + (event.deltaY > 0 ? -0.08 : 0.08));
}

function pointerDown(event) {
    const page = getActivePage();
    if (!page) {
        return;
    }

    if (!canDraw()) {
        showToast("You have view-only access on this board.");
        return;
    }

    const point = getCanvasPoint(event);
    if (state.tool === "text") {
        const text = window.prompt("Text to place on the board:");
        if (!text || !text.trim()) {
            return;
        }

        sendElement({
            type: "text",
            color: state.strokeColor,
            fillColor: "transparent",
            strokeWidth: 1,
            x: point.x,
            y: point.y,
            width: Math.max(160, text.length * 18),
            height: 54,
            text: text.trim().slice(0, 220),
            fontSize: Math.max(18, state.strokeWidth * 5)
        });
        return;
    }

    if (state.tool === "eraser") {
        const target = findElementAtPoint(point);
        if (target) {
            send("removeElement", {
                boardId: state.currentBoard.id,
                pageId: page.id,
                elementId: target.id
            });
        }
        return;
    }

    state.isDrawing = true;
    dom.boardCanvas.setPointerCapture(event.pointerId);
    const base = {
        id: makeId("el"),
        type: state.tool,
        color: state.strokeColor,
        fillColor: state.tool === "rectangle" || state.tool === "circle" ? state.fillColor : "transparent",
        strokeWidth: state.strokeWidth,
        opacity: 1,
        points: [],
        x: point.x,
        y: point.y,
        width: 0,
        height: 0,
        fontSize: 34
    };

    if (state.tool === "pen") {
        base.points = [point];
    } else if (state.tool === "line") {
        base.points = [point, point];
    }

    state.draftElement = base;
    renderCanvas();
}

function pointerMove(event) {
    if (!state.isDrawing || !state.draftElement) {
        return;
    }

    const point = getCanvasPoint(event);
    const draft = state.draftElement;

    if (draft.type === "pen") {
        const last = draft.points[draft.points.length - 1];
        if (!last || distance(last, point) > 2) {
            draft.points.push(point);
        }
    } else if (draft.type === "line") {
        draft.points[1] = point;
    } else {
        draft.width = point.x - draft.x;
        draft.height = point.y - draft.y;
    }

    renderCanvas();
}

function pointerUp(event) {
    if (!state.isDrawing || !state.draftElement) {
        return;
    }

    dom.boardCanvas.releasePointerCapture(event.pointerId);
    const element = normalizeElement(state.draftElement);
    cancelDraft();

    if (!isMeaningfulElement(element)) {
        return;
    }

    sendElement(element);
}

function cancelDraft() {
    state.isDrawing = false;
    state.draftElement = null;
    renderCanvas();
}

function sendElement(element) {
    const page = getActivePage();
    if (!state.currentBoard || !page) {
        return;
    }

    send("addElement", {
        boardId: state.currentBoard.id,
        pageId: page.id,
        element
    });
}

function addPage() {
    if (!state.currentBoard || !canManagePages()) {
        showToast("Only curators and owners can add pages.");
        return;
    }

    state.pendingLocalPageAdd = true;
    send("addPage", { boardId: state.currentBoard.id });
}

function removePage(pageId) {
    if (!state.currentBoard || !canManagePages()) {
        showToast("Only curators and owners can remove pages.");
        return;
    }

    send("removePage", { boardId: state.currentBoard.id, pageId });
}

function updateMemberRole(event) {
    event.preventDefault();
    if (!state.currentBoard || !canManagePermissions()) {
        showToast("Only the owner can manage permissions.");
        return;
    }

    const targetNickname = dom.permissionNicknameInput.value.trim();
    if (!targetNickname) {
        return;
    }

    send("updateMemberRole", {
        boardId: state.currentBoard.id,
        targetNickname,
        role: dom.permissionRoleInput.value
    });
    dom.permissionNicknameInput.value = "";
}

function getActivePage() {
    return state.currentBoard?.pages?.find(page => page.id === state.activePageId) || null;
}

function renderCanvas() {
    const canvas = dom.boardCanvas;
    const ratio = window.devicePixelRatio || 1;
    canvas.style.width = `${BOARD_WIDTH * state.zoom}px`;
    canvas.style.height = `${BOARD_HEIGHT * state.zoom}px`;
    canvas.width = Math.round(BOARD_WIDTH * state.zoom * ratio);
    canvas.height = Math.round(BOARD_HEIGHT * state.zoom * ratio);

    ctx.setTransform(state.zoom * ratio, 0, 0, state.zoom * ratio, 0, 0);
    drawBoardBackground(ctx, BOARD_WIDTH, BOARD_HEIGHT);

    const page = getActivePage();
    if (page) {
        drawElements(ctx, page.elements);
    } else {
        drawEmptyMessage(ctx);
    }

    if (state.draftElement) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        drawElement(ctx, state.draftElement);
        ctx.restore();
    }
}

function drawBoardBackground(targetCtx, width, height) {
    targetCtx.save();
    targetCtx.clearRect(0, 0, width, height);
    targetCtx.fillStyle = "#fffdf7";
    targetCtx.fillRect(0, 0, width, height);
    targetCtx.strokeStyle = "rgba(16, 35, 31, 0.045)";
    targetCtx.lineWidth = 1;

    for (let x = 0; x <= width; x += 40) {
        targetCtx.beginPath();
        targetCtx.moveTo(x, 0);
        targetCtx.lineTo(x, height);
        targetCtx.stroke();
    }

    for (let y = 0; y <= height; y += 40) {
        targetCtx.beginPath();
        targetCtx.moveTo(0, y);
        targetCtx.lineTo(width, y);
        targetCtx.stroke();
    }

    targetCtx.restore();
}

function drawEmptyMessage(targetCtx) {
    targetCtx.save();
    targetCtx.fillStyle = "rgba(16, 35, 31, 0.34)";
    targetCtx.font = "900 78px Georgia, serif";
    targetCtx.fillText("Start drawing together", 140, 180);
    targetCtx.font = "28px Trebuchet MS, sans-serif";
    targetCtx.fillText("Pick a tool, add pages, and export the result when you are ready.", 148, 230);
    targetCtx.restore();
}

function drawElements(targetCtx, elements) {
    for (const element of elements) {
        drawElement(targetCtx, element);
    }
}

function drawElement(targetCtx, element) {
    targetCtx.save();
    targetCtx.globalAlpha = element.opacity ?? 1;
    targetCtx.strokeStyle = element.color || "#10231f";
    targetCtx.fillStyle = element.fillColor && element.fillColor !== "transparent" ? withAlpha(element.fillColor, 0.18) : "transparent";
    targetCtx.lineWidth = element.strokeWidth || 4;
    targetCtx.lineCap = "round";
    targetCtx.lineJoin = "round";

    if (element.type === "pen") {
        drawPolyline(targetCtx, element.points || []);
    }

    if (element.type === "line") {
        const points = element.points || [];
        if (points.length >= 2) {
            targetCtx.beginPath();
            targetCtx.moveTo(points[0].x, points[0].y);
            targetCtx.lineTo(points[1].x, points[1].y);
            targetCtx.stroke();
        }
    }

    if (element.type === "rectangle") {
        const box = normalizedBox(element);
        if (element.fillColor !== "transparent") {
            targetCtx.fillRect(box.x, box.y, box.width, box.height);
        }
        targetCtx.strokeRect(box.x, box.y, box.width, box.height);
    }

    if (element.type === "circle") {
        const box = normalizedBox(element);
        targetCtx.beginPath();
        targetCtx.ellipse(box.x + box.width / 2, box.y + box.height / 2, Math.max(1, box.width / 2), Math.max(1, box.height / 2), 0, 0, Math.PI * 2);
        if (element.fillColor !== "transparent") {
            targetCtx.fill();
        }
        targetCtx.stroke();
    }

    if (element.type === "text") {
        targetCtx.fillStyle = element.color || "#10231f";
        targetCtx.font = `900 ${element.fontSize || 34}px Georgia, serif`;
        targetCtx.textBaseline = "top";
        wrapText(targetCtx, element.text || "", element.x, element.y, Math.max(160, element.width || 500), (element.fontSize || 34) * 1.2);
    }

    targetCtx.restore();
}

function drawPolyline(targetCtx, points) {
    if (!points.length) {
        return;
    }

    targetCtx.beginPath();
    targetCtx.moveTo(points[0].x, points[0].y);

    for (let i = 1; i < points.length - 1; i += 1) {
        const midX = (points[i].x + points[i + 1].x) / 2;
        const midY = (points[i].y + points[i + 1].y) / 2;
        targetCtx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }

    if (points.length > 1) {
        const last = points[points.length - 1];
        targetCtx.lineTo(last.x, last.y);
    }

    targetCtx.stroke();
}

function wrapText(targetCtx, text, x, y, maxWidth, lineHeight) {
    const words = text.split(/\s+/);
    let line = "";
    let cursorY = y;

    for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (targetCtx.measureText(test).width > maxWidth && line) {
            targetCtx.fillText(line, x, cursorY);
            line = word;
            cursorY += lineHeight;
        } else {
            line = test;
        }
    }

    if (line) {
        targetCtx.fillText(line, x, cursorY);
    }
}

function scheduleThumbnailSave() {
    clearTimeout(state.thumbnailTimer);
    state.thumbnailTimer = setTimeout(saveThumbnail, 500);
}

function saveThumbnail() {
    const page = getActivePage();
    if (!state.currentBoard || !page || !canDraw()) {
        return;
    }

    const thumbnail = renderPageToDataUrl(page, 520, 325, "image/jpeg", 0.72);
    page.thumbnailDataUrl = thumbnail;
    send("saveThumbnail", {
        boardId: state.currentBoard.id,
        pageId: page.id,
        thumbnailDataUrl: thumbnail
    });
    renderPages();
}

function renderPageToDataUrl(page, width, height, type = "image/png", quality = 0.9) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const targetCtx = canvas.getContext("2d");
    const scale = Math.min(width / BOARD_WIDTH, height / BOARD_HEIGHT);
    const offsetX = (width - BOARD_WIDTH * scale) / 2;
    const offsetY = (height - BOARD_HEIGHT * scale) / 2;
    targetCtx.fillStyle = "#fffdf7";
    targetCtx.fillRect(0, 0, width, height);
    targetCtx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    drawBoardBackground(targetCtx, BOARD_WIDTH, BOARD_HEIGHT);
    drawElements(targetCtx, page.elements || []);
    return canvas.toDataURL(type, quality);
}

function exportJpeg() {
    const page = getActivePage();
    if (!page) {
        showToast("There is no page to export.");
        return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = BOARD_WIDTH;
    canvas.height = BOARD_HEIGHT;
    const targetCtx = canvas.getContext("2d");
    drawBoardBackground(targetCtx, BOARD_WIDTH, BOARD_HEIGHT);
    drawElements(targetCtx, page.elements || []);
    const link = document.createElement("a");
    const safeName = (state.currentBoard?.name || "museboard").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    link.download = `${safeName || "museboard"}-${page.index}.jpg`;
    link.href = canvas.toDataURL("image/jpeg", 0.92);
    link.click();
}

function findElementAtPoint(point) {
    const page = getActivePage();
    if (!page) {
        return null;
    }

    for (let i = page.elements.length - 1; i >= 0; i -= 1) {
        if (hitTest(page.elements[i], point)) {
            return page.elements[i];
        }
    }

    return null;
}

function hitTest(element, point) {
    const tolerance = Math.max(10, (element.strokeWidth || 4) + 8);

    if (element.type === "pen" || element.type === "line") {
        const points = element.points || [];
        for (let i = 0; i < points.length - 1; i += 1) {
            if (distanceToSegment(point, points[i], points[i + 1]) <= tolerance) {
                return true;
            }
        }
        return false;
    }

    if (element.type === "rectangle") {
        const box = inflateBox(normalizedBox(element), tolerance);
        return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
    }

    if (element.type === "circle") {
        const box = inflateBox(normalizedBox(element), tolerance);
        const rx = box.width / 2;
        const ry = box.height / 2;
        const cx = box.x + rx;
        const cy = box.y + ry;
        return ((point.x - cx) ** 2) / (rx ** 2) + ((point.y - cy) ** 2) / (ry ** 2) <= 1;
    }

    if (element.type === "text") {
        const box = {
            x: element.x,
            y: element.y,
            width: Math.max(160, element.width || (element.text || "").length * (element.fontSize || 34) * 0.55),
            height: Math.max(element.fontSize || 34, element.height || (element.fontSize || 34) * 1.3)
        };
        return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
    }

    return false;
}

function getCanvasPoint(event) {
    const rect = dom.boardCanvas.getBoundingClientRect();
    return {
        x: clamp((event.clientX - rect.left) / state.zoom, 0, BOARD_WIDTH),
        y: clamp((event.clientY - rect.top) / state.zoom, 0, BOARD_HEIGHT)
    };
}

function normalizeElement(element) {
    if (element.type === "rectangle" || element.type === "circle") {
        const box = normalizedBox(element);
        return { ...element, ...box };
    }

    return element;
}

function normalizedBox(element) {
    const x = element.width < 0 ? element.x + element.width : element.x;
    const y = element.height < 0 ? element.y + element.height : element.y;
    return {
        x,
        y,
        width: Math.abs(element.width),
        height: Math.abs(element.height)
    };
}

function inflateBox(box, amount) {
    return {
        x: box.x - amount,
        y: box.y - amount,
        width: box.width + amount * 2,
        height: box.height + amount * 2
    };
}

function isMeaningfulElement(element) {
    if (element.type === "pen") {
        return (element.points || []).length > 2;
    }

    if (element.type === "line") {
        return (element.points || []).length >= 2 && distance(element.points[0], element.points[1]) > 6;
    }

    return element.width > 5 && element.height > 5;
}

function getMyRole() {
    const members = state.currentBoard?.members || {};
    const found = Object.values(members).find(member => member.nickname.toLowerCase() === (state.nickname || "Guest").toLowerCase());
    return found?.role || "Editor";
}

function canDraw() {
    return ["Editor", "Curator", "Owner"].includes(getMyRole());
}

function canManagePages() {
    return ["Curator", "Owner"].includes(getMyRole());
}

function canManagePermissions() {
    return getMyRole() === "Owner";
}

function ensureNickname() {
    if (!state.nickname) {
        state.nickname = "Guest";
        localStorage.setItem("museboard.nickname", state.nickname);
        updateNicknameUI();
    }
}

function setStatus(text) {
    dom.statusLabel.textContent = text;
}

function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    dom.toastHost.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
}

function formatRelative(value) {
    const date = new Date(value);
    const seconds = Math.max(1, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) {
        return "just now";
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes}m ago`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${hours}h ago`;
    }
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function initials(name) {
    return String(name || "G")
        .split(/\s+/)
        .slice(0, 2)
        .map(part => part[0]?.toUpperCase() || "")
        .join("");
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function distanceToSegment(point, start, end) {
    const lengthSquared = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
    if (lengthSquared === 0) {
        return distance(point, start);
    }

    const t = clamp(((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / lengthSquared, 0, 1);
    return distance(point, {
        x: start.x + t * (end.x - start.x),
        y: start.y + t * (end.y - start.y)
    });
}

function withAlpha(hex, alpha) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) {
        return hex;
    }

    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function makeId(prefix) {
    if (crypto.randomUUID) {
        return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
    }

    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

init();
