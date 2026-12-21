  /* ========================================================================
   * EXPOSE API FOR TESTING & INSPECTION
   * ======================================================================== */
  root.__COMPARADOR_API__ = {
    VERSION: VERSION,
    DiffEngine: DiffEngine,
    MarkdownVisualDiff: MarkdownVisualDiff,
    FolderLoader: FolderLoader,
    FeedbackManager: FeedbackManager,
    SnapshotExporter: SnapshotExporter,
    CommentRelocator: CommentRelocator,
    AutoRefreshController: AutoRefreshController,
    getInitialShellHtml: function () { return INITIAL_SHELL_HTML; }
  };

