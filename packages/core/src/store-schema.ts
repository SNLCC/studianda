/**
 * SQLite schema DDL（从 store.ts 的 migrate() 抽出）。
 * 只包含 CREATE TABLE/INDEX/TRIGGER 的 IF NOT EXISTS 基线；列级增量仍在 store.ts 的 migrate()。
 */
export const SCHEMA_SQL = `      CREATE TABLE IF NOT EXISTS schema_meta(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents(
        id TEXT PRIMARY KEY,
        name TEXT,
        pages INTEGER,
        current_page INTEGER DEFAULT 1,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        deleted INTEGER DEFAULT 0,
        storage_kind TEXT DEFAULT 'copy',
        external_path TEXT DEFAULT '',
        external_key TEXT DEFAULT '',
        file_stamp TEXT DEFAULT '',
        tags TEXT DEFAULT '[]',
        author TEXT DEFAULT '',
        -- schema_version 50：题录责任者 JSON（作者/编辑/译者/贡献者/审稿人）；'' = 按 author 回填。
        creators_json TEXT DEFAULT '',
        publication TEXT DEFAULT '',
        -- schema_version 51：图书出版地（GB/T 7714 的「出版地: 出版社」；期刊不用，空串=未知）。
        publisher_place TEXT DEFAULT '',
        -- schema_version 36/37：发表年份、卷、期与文献页码（用于题录展示与 PDF 文件名；空串=未知）。
        year TEXT DEFAULT '',
        volume TEXT DEFAULT '',
        issue TEXT DEFAULT '',
        page_range TEXT DEFAULT '',
        doi TEXT DEFAULT '',
        title_key TEXT DEFAULT '',
        sha256 TEXT DEFAULT '',
        size_bytes INTEGER DEFAULT 0,
        path TEXT DEFAULT '',
        doc_type TEXT DEFAULT '',
        folder_id TEXT DEFAULT '',
        manual_order REAL DEFAULT 0,
        -- schema_version 26：题录来源 + Zotero collection 同步状态（都能为 NULL/默认值）。
        metadata_source TEXT DEFAULT '',
        zotero_item_key TEXT DEFAULT '',
        zotero_collection_key TEXT DEFAULT '',
        zotero_missing INTEGER DEFAULT 0,
        -- schema_version 39：同一著作的版本分组归属与版本标注（空串 = 未分组 / 未标注）。
        -- 分组与题录解耦：题录仍逐条存，work_id 只表达「同一著作的多个版本/译本」。
        work_id TEXT DEFAULT '',
        version_label TEXT DEFAULT '',
        -- schema_version 47：题录语言（'' = 未设置，按题录文字自动识别）。
        language TEXT DEFAULT ''
      );

      -- schema_version 39：著作分组（同一著作的多个版本/译本）。
      -- 只存主版本指针，不存题录：组行题录永远读 primary_document_id 那一行 documents。
      -- 不变量由应用层维护：未删除成员 ≥2、主版本必须是未删除成员、成员不足时自动解散。
      CREATE TABLE IF NOT EXISTS works(
        id TEXT PRIMARY KEY,
        primary_document_id TEXT NOT NULL DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );

      -- 单层文件夹：文献只归属一个文件夹；folder_id '' 表示「未分类」。
      CREATE TABLE IF NOT EXISTS folders(
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );

      -- schema_version 22：逻辑项目（不绑目录，只给文献做逻辑分组）+ 文献链接表。
      -- 文献仍全局唯一（documents）；一个文献可属于多个项目；删项目只删链接、不删文献。
      -- 名称唯一性由 NOCASE 唯一索引保证（大小写不敏感；应用层先查一次给出中文错误，
      -- 唯一索引兜底并发写入，避免把裸 SQLite 约束错误抛给用户）。
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        archived_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS projects_name_unique
        ON projects(name COLLATE NOCASE);

      -- 项目 ↔ 文献链接。外键级联依赖连接上的 PRAGMA foreign_keys = ON（Store 已开启）：
      -- 删项目/删文献时链接自动清掉；应用层同时显式删除，双保险。
      CREATE TABLE IF NOT EXISTS project_documents(
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(project_id, document_id)
      );
      CREATE INDEX IF NOT EXISTS project_documents_document
        ON project_documents(document_id);
      -- 项目内部文件夹与关联项的归类/置顶信息（与 project_documents 等链接表并存）。
      CREATE TABLE IF NOT EXISTS project_folders(
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(project_id, path)
      );
      CREATE TABLE IF NOT EXISTS project_items(
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        item_kind TEXT NOT NULL,
        item_id TEXT NOT NULL,
        folder_path TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0,
        added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(project_id, item_kind, item_id)
      );
      CREATE INDEX IF NOT EXISTS project_items_project ON project_items(project_id, item_kind);

      -- schema_version 10：笔记图片资源登记表 + 引用表（笔记/批注 → 资源）。
      -- schema_version 42：ai_source 保存图片容器元数据里的 AI 生成/合成来源快照：
      --   NULL = 尚未检测（旧库升级/重建索引），'' = 已检测且无标识，否则为
      --   {"sources":["C2PA"...],"producer":"..."}。只读元数据，不改像素、不删标识。
      CREATE TABLE IF NOT EXISTS note_assets(
        asset_id TEXT PRIMARY KEY,
        filename TEXT NOT NULL UNIQUE,
        mime TEXT DEFAULT '',
        size_bytes INTEGER DEFAULT 0,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        ref_count INTEGER DEFAULT 0,
        last_referenced TEXT DEFAULT '',
        ai_source TEXT
      );

      CREATE TABLE IF NOT EXISTS note_asset_refs(
        asset_id TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        PRIMARY KEY(asset_id, source_kind, source_id)
      );

      CREATE INDEX IF NOT EXISTS note_asset_refs_source
        ON note_asset_refs(source_kind, source_id);
      CREATE INDEX IF NOT EXISTS note_asset_refs_asset
        ON note_asset_refs(asset_id);

      CREATE TABLE IF NOT EXISTS annotations(
        id TEXT PRIMARY KEY,
        document_id TEXT,
        page INTEGER,
        quote TEXT,
        content TEXT,
        rects TEXT,
        color TEXT,
        deleted INTEGER DEFAULT 0,
        style TEXT DEFAULT 'highlight',
        translation_excerpt TEXT DEFAULT '',
        -- schema_version 38：写在译文上时绑定的原文锚点与译文修订（旧批注为空串）。
        translation_anchor_id TEXT DEFAULT '',
        translation_revision_id TEXT DEFAULT '',
        external_key TEXT DEFAULT '',
        -- schema_version 21：内容来源（'ai' = 系统代写的 AI 生成内容，'user' = 用户内容）。
        origin TEXT NOT NULL DEFAULT 'user',
        -- schema_version 28：写入这条内容的 agent 名字（MCP clientInfo.name）；用户写入为空串。
        agent_name TEXT NOT NULL DEFAULT '',
        -- schema_version 45：多段原文区间（JSON 数组，空串 = 旧数据按 page/rects/quote 合成单段）。
        segments TEXT NOT NULL DEFAULT '',
        -- schema_version 45：被并入另一条批注时指向目标批注 id（源批注软删除、留在回收站）。
        merged_into TEXT NOT NULL DEFAULT '',
        -- schema_version 45：合并记录 id（仅被并入的源批注有值；撤销合并时按它定位）。
        merge_id TEXT NOT NULL DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );

      -- schema_version 45：合并记录。撤销合并需要目标批注合并前的快照，
      -- 只记被合并影响的字段，撤销时原样写回。
      CREATE TABLE IF NOT EXISTS annotation_merges(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_before TEXT NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS annotation_merges_target
        ON annotation_merges(target_id);

      -- schema_version 45：批注之间的关系边（读者自己把两条批注联系起来）。
      -- 关系对称：from_id/to_id 按 id 字典序规范化，同一对批注的同一类型只存一条。
      CREATE TABLE IF NOT EXISTS annotation_links(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'related',
        note TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS annotation_links_from
        ON annotation_links(from_id);
      CREATE INDEX IF NOT EXISTS annotation_links_to
        ON annotation_links(to_id);
      CREATE INDEX IF NOT EXISTS annotation_links_document
        ON annotation_links(document_id);

      CREATE TABLE IF NOT EXISTS settings(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chunks(
        id TEXT PRIMARY KEY,
        document_id TEXT,
        page INTEGER,
        text TEXT,
        bbox TEXT,
        bbox_space TEXT DEFAULT 'pdf'
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        text,
        tokenize = 'trigram'
      );

      CREATE TABLE IF NOT EXISTS vectors(
        chunk_id TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        dim INTEGER NOT NULL,
        vector BLOB NOT NULL,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS embedding_cache(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS audit_cache(
        key TEXT PRIMARY KEY,
        report TEXT NOT NULL,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS notes(
        id TEXT PRIMARY KEY,
        document_id TEXT,
        page INTEGER,
        quote TEXT,
        content TEXT,
        external_key TEXT DEFAULT '',
        folder_path TEXT DEFAULT '',
        tags TEXT DEFAULT '[]',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        deleted INTEGER DEFAULT 0,
        -- schema_version 19：手动排序位置（越小越靠前，只由拖拽排序改变）。
        manual_order REAL DEFAULT 0,
        -- schema_version 21：内容来源（'ai' = 系统代写的 AI 生成内容，'user' = 用户内容）。
        origin TEXT NOT NULL DEFAULT 'user',
        -- schema_version 28：写入这条内容的 agent 名字（MCP clientInfo.name）；用户写入为空串。
        agent_name TEXT NOT NULL DEFAULT '',
        -- schema_version 38：写在译文上时绑定的原文锚点、译文修订与摘录快照。
        translation_anchor_id TEXT DEFAULT '',
        translation_revision_id TEXT DEFAULT '',
        translation_excerpt TEXT DEFAULT '',
        -- schema_version 43：灵感记录（与笔记同表）。kind='idea' 时 idea_status 为
        -- inbox/sorted/converted；idea_converted 保存已转出目标（JSON：{kind,id}）。
        -- 普通笔记 kind='note'、后两列为空串；旧行由列默认值覆盖。
        kind TEXT NOT NULL DEFAULT 'note',
        idea_status TEXT NOT NULL DEFAULT '',
        idea_converted TEXT NOT NULL DEFAULT '',
        -- schema_version 44：灵感关联的论文/课题项目（projects.id；'' = 未关联）。
        idea_project_id TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS note_folders(
        path TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages(
        id INTEGER PRIMARY KEY,
        document_id TEXT,
        role TEXT,
        content TEXT,
        sources TEXT,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        metadata TEXT DEFAULT '{}',
        session_id TEXT DEFAULT 'legacy',
        -- schema_version 24：消息作用域显式化（'document' | 'corpus'）。
        -- 跨篇会话消息仍复用 messages、document_id 写空串哨兵，但归属语义不再靠哨兵推断。
        scope_kind TEXT NOT NULL DEFAULT 'document',
        -- schema_version 24：assistant 消息的审计摘要 JSON（只存计数/状态，不存正文）。
        -- 旧消息/非 assistant 消息为 NULL；读取侧解析失败按「没有摘要」降级。
        audit_summary TEXT
      );

      -- schema_version 15：阅读伙伴会话正式落表（原先的 settings JSON 清单迁移到这里）。
      -- messages.session_id 取代「从 metadata JSON 里取会话」；旧消息迁移为 legacy。
      CREATE TABLE IF NOT EXISTS document_chat_sessions(
        document_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP,
        context_summary TEXT DEFAULT '',
        summary_upto INTEGER DEFAULT 0,
        transcript_version INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(document_id, id)
      );
      CREATE INDEX IF NOT EXISTS document_chat_sessions_document
        ON document_chat_sessions(document_id, updated);
      CREATE INDEX IF NOT EXISTS messages_session ON messages(document_id, session_id, id);

      -- schema_version 23：跨文献（语料）会话。**不改** document_chat_sessions 的主键，
      -- 也不把其 document_id 改成可空：跨篇会话是另一张表，范围冻结在建立时的文献快照
      -- （之后库里的新文献不自动加入）；消息复用 messages，document_id 用空串哨兵
      -- 表示「不属于任何单篇文献」，只靠 session_id 归属；schema_version 24 起同时把
      -- scope_kind 显式记为 'corpus'（空串哨兵只是复用表的兼容手段，不再是唯一语义）。
      CREATE TABLE IF NOT EXISTS corpus_sessions(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        archived_at TEXT NOT NULL DEFAULT '',
        -- schema_version 25：来源项目快照（用 projectId 建会话时落库，否则为 NULL）。
        -- 故意不建外键：项目被删后 id 允许悬空，不连带删除会话；name 存建会话时的项目名，
        -- 项目之后改名/删除仍能显示当时名字（读取方不做删除判断）。
        source_project_id TEXT,
        source_project_name TEXT
      );
      CREATE INDEX IF NOT EXISTS corpus_sessions_updated
        ON corpus_sessions(updated_at);

      -- 会话 ↔ 文献快照。故意不建 documents 外键：文献被移入回收站/彻底删除后，
      -- 这里仍保留当初选择的范围，读取时会跳过该文献并在响应里如实报告（而不是静默缩范围）。
      CREATE TABLE IF NOT EXISTS corpus_session_documents(
        session_id TEXT NOT NULL REFERENCES corpus_sessions(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL,
        PRIMARY KEY(session_id, document_id)
      );
      CREATE INDEX IF NOT EXISTS corpus_session_documents_document
        ON corpus_session_documents(document_id);

      CREATE TABLE IF NOT EXISTS translation_pages(
        document_id TEXT,
        page INTEGER,
        source_hash TEXT,
        engine TEXT,
        status TEXT DEFAULT 'pending',
        error TEXT DEFAULT '',
        done INTEGER DEFAULT 0,
        total INTEGER DEFAULT 0,
        -- schema_version 38：这一页译文对应的目标语言（切换目标语言不覆盖旧语言）。
        target_language TEXT DEFAULT '',
        updated TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(document_id, page)
      );

      -- schema_version 38：原文锚点。只增不删；旧批注/笔记靠它找回当时的原文位置，
      -- 即使译文重译、源文重新识别导致 block id 变化也不受影响。
      CREATE TABLE IF NOT EXISTS translation_anchors(
        id TEXT PRIMARY KEY,
        anchor_key TEXT NOT NULL,
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL,
        block_id TEXT DEFAULT '',
        segment INTEGER DEFAULT 0,
        kind TEXT DEFAULT 'paragraph',
        section_index INTEGER DEFAULT -1,
        section_title TEXT DEFAULT '',
        source TEXT DEFAULT '',
        source_hash TEXT DEFAULT '',
        bbox TEXT DEFAULT '[]',
        line_boxes TEXT DEFAULT '[]',
        target_language TEXT DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS translation_anchors_document_key
        ON translation_anchors(document_id, anchor_key);
      CREATE INDEX IF NOT EXISTS translation_anchors_document_page
        ON translation_anchors(document_id, page, segment);

      CREATE TABLE IF NOT EXISTS translation_segments(
        id TEXT PRIMARY KEY,
        document_id TEXT,
        page INTEGER,
        segment INTEGER,
        source TEXT,
        source_hash TEXT,
        text TEXT,
        engine TEXT,
        service TEXT,
        terms TEXT,
        unknown_terms TEXT,
        coverage REAL,
        edited INTEGER DEFAULT 0,
        origin TEXT DEFAULT 'machine',
        previous_text TEXT DEFAULT '',
        previous_origin TEXT DEFAULT '',
        -- schema_version 38：当前译文对应的原文锚点、目标语言、修订与状态。
        anchor_id TEXT DEFAULT '',
        anchor_key TEXT DEFAULT '',
        block_id TEXT DEFAULT '',
        kind TEXT DEFAULT 'paragraph',
        section_title TEXT DEFAULT '',
        target_language TEXT DEFAULT '',
        revision INTEGER DEFAULT 0,
        revision_id TEXT DEFAULT '',
        status TEXT DEFAULT 'done',
        error TEXT DEFAULT '',
        bbox TEXT DEFAULT '[]',
        line_boxes TEXT DEFAULT '[]',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      -- schema_version 38：译文修订（不可变）。批注/笔记保存 revision_id，重译只追加新修订，
      -- 不修改旧行；因此旧批注看到的译文文字与出处永远可复现。
      CREATE TABLE IF NOT EXISTS translation_revisions(
        id TEXT PRIMARY KEY,
        segment_id TEXT DEFAULT '',
        anchor_id TEXT DEFAULT '',
        document_id TEXT DEFAULT '',
        page INTEGER DEFAULT 0,
        target_language TEXT DEFAULT '',
        text TEXT DEFAULT '',
        engine TEXT DEFAULT '',
        service TEXT DEFAULT '',
        origin TEXT DEFAULT 'machine',
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS translation_revisions_document_page
        ON translation_revisions(document_id, page, created);
      CREATE INDEX IF NOT EXISTS translation_revisions_anchor
        ON translation_revisions(anchor_id, created);

      -- schema_version 40：翻译任务落库（跨重启续跑与覆盖统计）。
      -- document_id 唯一：同一文献同一时刻只有一个翻译任务（内存态 + 这一行同源）。
      -- 启动迁移会把上次没正常收尾的 running 如实改判 interrupted；绝不自动重放当时
      -- 可能已经发出、但结果未确认的收费请求，续跑只补缺失/为空的段。
      CREATE TABLE IF NOT EXISTS translation_jobs(
        document_id TEXT PRIMARY KEY,
        target_language TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'idle',
        total INTEGER NOT NULL DEFAULT 0,
        done INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        skipped INTEGER NOT NULL DEFAULT 0,
        current_page INTEGER,
        error TEXT NOT NULL DEFAULT '',
        config_fingerprint TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );

      -- 同一页同一段只能有一行译文：历史版本按 id upsert + 重译换新 id，会累积重复行，
      -- 表现为界面重复段落、done/total 虚高。先按"人工改稿优先，其次更新时间新者"去重，
      -- 再建唯一索引；索引存在后 ON CONFLICT(document_id,page,segment) 才成立。
      DELETE FROM translation_segments WHERE rowid NOT IN (
        SELECT keep.rowid FROM translation_segments keep
        WHERE NOT EXISTS (
          SELECT 1 FROM translation_segments better
          WHERE better.document_id = keep.document_id
            AND better.page = keep.page
            AND better.segment = keep.segment
            AND better.rowid <> keep.rowid
            AND (
              (better.origin = 'user' AND keep.origin <> 'user')
              OR ((better.origin = 'user') = (keep.origin = 'user')
                  AND IFNULL(better.updated, '') > IFNULL(keep.updated, ''))
              OR ((better.origin = 'user') = (keep.origin = 'user')
                  AND IFNULL(better.updated, '') = IFNULL(keep.updated, '')
                  AND better.rowid > keep.rowid)
            )
        )
      );
      CREATE UNIQUE INDEX IF NOT EXISTS translation_segments_doc_page_segment
        ON translation_segments(document_id, page, segment);

      CREATE TABLE IF NOT EXISTS page_edits(
        document_id TEXT,
        page INTEGER,
        version TEXT,
        text TEXT,
        origin TEXT,
        boxes TEXT DEFAULT '',
        PRIMARY KEY(document_id, page)
      );

      -- schema 29：逐页 OCR 覆盖（「这本识别过多少页」的持久记录）。
      -- 只记「这一页被 OCR 引擎处理过」，与 page_edits 里的正文分开：
      -- 用户后来校订正文（origin 变成 'user'）不会让覆盖倒退，改成识别过就一直是识别过。
      -- version 存识别时的文件 sha256；PDF 被替换后旧记录按版本失效（与 page_edits 同口径）。
      CREATE TABLE IF NOT EXISTS ocr_pages(
        document_id TEXT,
        page INTEGER,
        version TEXT DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(document_id, page)
      );

      -- schema 30：页边书签（同一页允许多条）。
      -- 只存页码、剪裁、颜色、纹样与短标签，不存正文；随文献删除/清空数据一起清理。
      CREATE TABLE IF NOT EXISTS bookmarks(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL,
        shape TEXT NOT NULL DEFAULT 'A',
        color TEXT NOT NULL DEFAULT 'celadon',
        pattern TEXT NOT NULL DEFAULT 'ridge',
        label TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS bookmarks_document_page
        ON bookmarks(document_id, page);

      -- schema 31：投稿台。
      -- 同一篇论文可以有多次投稿（manuscripts → submissions）；同一期刊也可以被多次投稿。
      CREATE TABLE IF NOT EXISTS manuscripts(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        -- schema 52：关联的语义写作稿 id（writings / manuscript.json）；'' = 未关联。
        writing_id TEXT DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS journals(
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        level TEXT NOT NULL DEFAULT '',
        official_url TEXT NOT NULL DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS submissions(
        id TEXT PRIMARY KEY,
        manuscript_id TEXT NOT NULL,
        journal_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'submitted',
        submitted_on TEXT NOT NULL,
        expected_on TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        reminder_mode TEXT NOT NULL DEFAULT 'interval',
        reminder_interval_days INTEGER NOT NULL DEFAULT 14,
        reminder_time TEXT NOT NULL DEFAULT '09:00',
        reminder_next_on TEXT NOT NULL DEFAULT '',
        reminder_last_notified_on TEXT NOT NULL DEFAULT '',
        reminder_snoozed_until TEXT NOT NULL DEFAULT '',
        reminder_enabled INTEGER NOT NULL DEFAULT 1,
        archived INTEGER NOT NULL DEFAULT 0,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS submissions_manuscript ON submissions(manuscript_id);
      CREATE INDEX IF NOT EXISTS submissions_journal ON submissions(journal_id);
      CREATE INDEX IF NOT EXISTS submissions_status ON submissions(status);
      CREATE INDEX IF NOT EXISTS submissions_submitted ON submissions(submitted_on);
      CREATE INDEX IF NOT EXISTS submissions_reminder ON submissions(reminder_next_on);

      CREATE TABLE IF NOT EXISTS submission_stages(
        id TEXT PRIMARY KEY,
        submission_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        occurred_on TEXT NOT NULL,
        -- schema_version 34：阶段自己的预计完成日期（预计日期属于阶段，不属于期刊/投稿）。
        expected_on TEXT NOT NULL DEFAULT '',
        feedback TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS submission_stages_submission
        ON submission_stages(submission_id, occurred_on, sort_order, created);

      -- agent 对投稿台的受控写操作：before/after 整条快照，撤销时整条恢复。
      CREATE TABLE IF NOT EXISTS submission_operations(
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        submission_id TEXT NOT NULL,
        before_json TEXT NOT NULL,
        after_json TEXT NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        undone_at TEXT
      );

      CREATE TABLE IF NOT EXISTS doc_navigation(
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(document_id, page, kind)
      );

      CREATE TABLE IF NOT EXISTS doc_navigation_state(
        document_id TEXT PRIMARY KEY,
        enabled INTEGER DEFAULT 0,
        built_at TEXT,
        source_hash TEXT,
        node_count INTEGER DEFAULT 0,
        last_used TEXT,
        file_stamp TEXT DEFAULT '',
        mask_revision TEXT DEFAULT '',
        build_state TEXT DEFAULT '',
        error TEXT DEFAULT ''
      );

      -- 用户指定的「目录页」：按这些页上的印刷目录生成导航（空 = 按标题规则/PDF 书签）。
      CREATE TABLE IF NOT EXISTS doc_navigation_toc(
        document_id TEXT PRIMARY KEY,
        pages TEXT NOT NULL DEFAULT '[]',
        updated TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS page_masks(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL DEFAULT 0,
        x0 REAL NOT NULL,
        y0 REAL NOT NULL,
        x1 REAL NOT NULL,
        y1 REAL NOT NULL,
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS reading_tasks(
        task TEXT PRIMARY KEY,
        payload TEXT,
        documents TEXT,
        updated REAL
      );

      CREATE TABLE IF NOT EXISTS checkpoints(
        task TEXT,
        stage TEXT,
        value TEXT,
        documents TEXT,
        updated REAL,
        PRIMARY KEY(task, stage)
      );

      -- schema_version 20：全书摘要缓存（分层：章节块摘要 → 合并后的全书摘要）。
      -- 按内容版本 + 提示词版本复用：文档没变就不重算，旧版本记录直接视为过期。
      CREATE TABLE IF NOT EXISTS book_summaries(
        document_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        block_key TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        pages_from INTEGER NOT NULL DEFAULT 0,
        pages_to INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        content_version TEXT NOT NULL DEFAULT '',
        prompt_version INTEGER NOT NULL DEFAULT 0,
        level INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        PRIMARY KEY(document_id, scope, block_key)
      );
      CREATE INDEX IF NOT EXISTS book_summaries_document ON book_summaries(document_id);

      -- schema_version 20：选区冻结快照（不可变）。
      -- 用户带选中原文提问时落一条 {text, text_hash, page, revision}；之后 OCR 重跑/页校订
      -- 改写导致旧回答对不上原文时，核验可以把“缺证”归因为「原文已变更」而不是模型编造。
      -- revision = 提问时该页文本的 sha256；原文变化会产生新 revision 的新快照，旧快照不更新。
      CREATE TABLE IF NOT EXISTS selection_snapshots(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL DEFAULT 0,
        text TEXT NOT NULL,
        text_hash TEXT NOT NULL,
        revision TEXT NOT NULL DEFAULT '',
        question TEXT DEFAULT '',
        created TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS selection_snapshots_unique
        ON selection_snapshots(document_id, text_hash, revision);
      CREATE INDEX IF NOT EXISTS selection_snapshots_document
        ON selection_snapshots(document_id, created);

      CREATE TABLE IF NOT EXISTS structure_pages(
        path TEXT,
        page INTEGER,
        version TEXT,
        value TEXT,
        PRIMARY KEY(path, page)
      );

      CREATE TABLE IF NOT EXISTS structures(
        document TEXT PRIMARY KEY,
        path TEXT,
        version TEXT,
        value TEXT
      );

      -- 参考文献用户编辑（修改/删除/新增）：识别结果之上的覆盖层。
      -- value 为 JSON（stamp + patch/entry）；识别版本变化后旧编辑视为失效。
      CREATE TABLE IF NOT EXISTS reference_edits(
        document_id TEXT NOT NULL,
        entry_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        updated TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(document_id, entry_id)
      );

      -- schema_version 27：历史遗留表，当前代码零读零写。旧版本曾把平台 API Key 的
      -- DPAPI 密文写在 value 的 encrypted_key 里；v27 迁移会清空所有行，但**保留表本身**，
      -- 以免旧版本回滚后查询该表时报 "no such table"。新库只会建出这张空表。
      CREATE TABLE IF NOT EXISTS platform_connections(
        id TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- schema_version 28：Agent 共享范围与写操作审计。当前 P0 scope 仍存 settings，
      -- 表先建好供 P1 迁入；agent_operations 记录每次可撤销写操作的 before/after 快照。
      CREATE TABLE IF NOT EXISTS agent_grants(
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'none',
        project_id TEXT,
        document_ids TEXT NOT NULL DEFAULT '[]',
        page INTEGER,
        page_end INTEGER,
        locator_json TEXT NOT NULL DEFAULT '{}',
        anchor_quote TEXT NOT NULL DEFAULT '',
        anchor_rects TEXT NOT NULL DEFAULT '',
        selection TEXT NOT NULL DEFAULT '',
        caps TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL,
        expires_at TEXT
      );

      CREATE TABLE IF NOT EXISTS agent_operations(
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL DEFAULT '',
        tool TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        dry_run INTEGER NOT NULL DEFAULT 0,
        request_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        before_json TEXT NOT NULL DEFAULT '{}',
        after_json TEXT NOT NULL DEFAULT '{}',
        created TEXT NOT NULL,
        applied_at TEXT,
        undone_at TEXT
      );

      CREATE INDEX IF NOT EXISTS agent_grants_expiry ON agent_grants(expires_at);
      CREATE INDEX IF NOT EXISTS agent_operations_created ON agent_operations(created DESC);

      -- schema 48：内置助手会话历史（跨会话记忆的持久化真源）。
      CREATE TABLE IF NOT EXISTS chat_sessions(
        id TEXT PRIMARY KEY,
        backend TEXT NOT NULL DEFAULT 'pi',
        surface TEXT NOT NULL DEFAULT 'reader',
        title TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages(
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        backend TEXT NOT NULL DEFAULT 'pi',
        surface TEXT NOT NULL DEFAULT 'reader',
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        created TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE INDEX IF NOT EXISTS chat_messages_session ON chat_messages(session_id, created);
      CREATE INDEX IF NOT EXISTS chat_sessions_updated ON chat_sessions(updated DESC);

      -- schema 48：内置助手后台长任务（jobs / goal 循环）。由 main 的 worker 认领执行。
      CREATE TABLE IF NOT EXISTS agent_tasks(
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL DEFAULT '',
        surface TEXT NOT NULL DEFAULT 'reader',
        kind TEXT NOT NULL DEFAULT 'task',
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        rounds INTEGER NOT NULL DEFAULT 0,
        max_rounds INTEGER NOT NULL DEFAULT 3,
        progress_json TEXT NOT NULL DEFAULT '{}',
        log_json TEXT NOT NULL DEFAULT '[]',
        error TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS agent_tasks_status ON agent_tasks(status, created);
      CREATE INDEX IF NOT EXISTS agent_tasks_session ON agent_tasks(session_id, created DESC);

      -- schema 28（预发布扩展）：MCP 侧 ask 等长任务持久化。
      CREATE TABLE IF NOT EXISTS agent_jobs(
        id TEXT PRIMARY KEY,
        agent_name TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        request_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        error TEXT,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS agent_jobs_agent ON agent_jobs(agent_name, created DESC);
      CREATE INDEX IF NOT EXISTS agent_jobs_status ON agent_jobs(status);

      -- 视觉读页缓存：按 (文献, 页, 模型, 文档版本) 命中；页面图像转录/解读是派生资料，
      -- 缓存只用于避免重复调用视觉模型，不能当作逐字原文证据。
      CREATE TABLE IF NOT EXISTS visual_cache(
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL,
        model TEXT NOT NULL,
        version TEXT NOT NULL,
        result TEXT NOT NULL,
        updated TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(document_id, page, model, version)
      );

      CREATE INDEX IF NOT EXISTS translation_page ON translation_segments(document_id, page);
      CREATE INDEX IF NOT EXISTS doc_navigation_document ON doc_navigation(document_id, page);
      CREATE INDEX IF NOT EXISTS page_mask_document ON page_masks(document_id, page);

      CREATE INDEX IF NOT EXISTS vectors_model ON vectors(model);
      CREATE INDEX IF NOT EXISTS chunk_document ON chunks(document_id, page);
      CREATE INDEX IF NOT EXISTS annotation_document ON annotations(document_id, page);
      CREATE INDEX IF NOT EXISTS document_deleted ON documents(deleted);
      CREATE INDEX IF NOT EXISTS document_sha256 ON documents(sha256);
      CREATE INDEX IF NOT EXISTS document_external_key ON documents(external_key);

      -- schema_version 14：检索索引版本号。
      -- 用一个单行版本表 + 触发器记录 chunks/派生数据（structures/translation_segments）
      -- 以及文献改名的变化；检索侧的内存倒排索引据此失效，避免返回旧词频/旧文献名。
      -- schema_version 32：阅读对话的中间材料与回答版本。
      -- 同一轮的回答及其来源/审计/覆盖/计划保存为一条 artifact；深入核验生成新 version。
      -- 只保存本轮实际返回给用户的结果，不保存模型思维链/原始 prompt。
      CREATE TABLE IF NOT EXISTS chat_turn_artifacts(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        parent_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        quality_level INTEGER NOT NULL DEFAULT 3,
        question TEXT NOT NULL DEFAULT '',
        answer TEXT NOT NULL DEFAULT '',
        response_json TEXT NOT NULL DEFAULT '{}',
        document_version TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_turn_artifacts_document
        ON chat_turn_artifacts(document_id, created DESC);
      CREATE INDEX IF NOT EXISTS chat_turn_artifacts_session
        ON chat_turn_artifacts(session_id, created DESC);

      -- schema_version 33：阅读笔记/证据缓存（L1）。
      -- 期刊可整篇一条；著作按结构单元/页块多条。文档版本变化后整批失效。
      -- schema_version 35：记录产生它的问答会话；删除会话时连带清理该会话的阅读记录。
      CREATE TABLE IF NOT EXISTS reading_notes(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        unit_id TEXT NOT NULL,
        unit_kind TEXT NOT NULL DEFAULT 'document',
        page_start INTEGER NOT NULL DEFAULT 1,
        page_end INTEGER NOT NULL DEFAULT 1,
        document_version TEXT NOT NULL DEFAULT '',
        note_json TEXT NOT NULL DEFAULT '{}',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL,
        updated TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS reading_notes_unit
        ON reading_notes(document_id, unit_id, document_version);
      CREATE INDEX IF NOT EXISTS reading_notes_document
        ON reading_notes(document_id, updated DESC);
      -- session_id 索引不能写在这里：旧库读 SCHEMA_SQL 时还没 ALTER 出这一列，
      -- 建索引会直接报 no such column 并让整个迁移回滚（实测导致 Core 启动失败 code=1）。
      -- 它由 store.migrate() 在补列之后统一创建。

      CREATE TABLE IF NOT EXISTS retrieval_revision(
        id INTEGER PRIMARY KEY CHECK (id = 1),
        value INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO retrieval_revision(id, value) VALUES (1, 0);

      -- schema_version 17：按文献的检索版本（阅读页索引缓存只受当前文献写入影响）。
      CREATE TABLE IF NOT EXISTS retrieval_document_revision(
        document_id TEXT PRIMARY KEY,
        value INTEGER NOT NULL DEFAULT 0
      );

      CREATE TRIGGER IF NOT EXISTS retrieval_revision_chunks_ai
        AFTER INSERT ON chunks BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_chunks_au
        AFTER UPDATE ON chunks BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_chunks_ad
        AFTER DELETE ON chunks BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_structures_ai
        AFTER INSERT ON structures BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_structures_au
        AFTER UPDATE ON structures BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_structures_ad
        AFTER DELETE ON structures BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_translations_ai
        AFTER INSERT ON translation_segments BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_translations_au
        AFTER UPDATE ON translation_segments BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_translations_ad
        AFTER DELETE ON translation_segments BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;
      CREATE TRIGGER IF NOT EXISTS retrieval_revision_documents_au
        AFTER UPDATE OF name ON documents BEGIN
          UPDATE retrieval_revision SET value = value + 1 WHERE id = 1;
        END;

      -- schema_version 41：工作台。todos = 本地待办；reading_minutes = 阅读时长按（本地日, 文献）累加。
      -- 待办只存关联文献 id，不建外键：文献删除后待办仍保留（展示时标注），不连带删除用户内容。
      CREATE TABLE IF NOT EXISTS todos(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        done_at TEXT NOT NULL DEFAULT '',
        due_on TEXT NOT NULL DEFAULT '',
        document_id TEXT NOT NULL DEFAULT '',
        sort_order REAL NOT NULL DEFAULT 0,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS todos_open ON todos(done, due_on, sort_order);

      CREATE TABLE IF NOT EXISTS reading_minutes(
        day TEXT NOT NULL,
        document_id TEXT NOT NULL,
        seconds INTEGER NOT NULL DEFAULT 0,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(day, document_id)
      );

      -- schema_version 52：学习活动时长（写作稿、结构拆解条目/写作模型、独立笔记、研究助手会话）。
      -- 与 reading_minutes 分开存：同一时刻只记一种来源（阅读页/写作稿优先），避免与阅读、写作时间重复。
      CREATE TABLE IF NOT EXISTS learning_minutes(
        day TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        seconds INTEGER NOT NULL DEFAULT 0,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(day, kind, target_id)
      );

      -- schema_version 53：外部写作（本地 Word 链接）。只存路径，不复制/上传文件；取消链接只软删记录。
      CREATE TABLE IF NOT EXISTS external_writings(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        project_id TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        folder_path TEXT NOT NULL DEFAULT '',
        deleted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS external_writings_updated ON external_writings(deleted, updated DESC);

      -- schema_version 54：文献条目下保存的常用析出条目（如某书的序言、某章），供引文直接复用。
      CREATE TABLE IF NOT EXISTS document_citation_parts(
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        part_json TEXT NOT NULL,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS document_citation_parts_doc
        ON document_citation_parts(document_id, deleted, updated DESC);

      -- schema_version 46：写作稿（writings，注意与投稿台的 manuscripts 区分）。
      -- 正文存 Markdown（引用标记 [[cite:<documentId>]]），引用顺序由正文首次出现决定；
        -- 样式 id 只存字符串；未选择/未导入样式时为空，渲染时按已注册的用户样式校验。
      CREATE TABLE IF NOT EXISTS writings(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        style_id TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        -- schema 52：关联项目 id（'' = 未关联）与来源笔记/灵感 id（'' = 无来源）。
        project_id TEXT DEFAULT '',
        source_note_id TEXT DEFAULT '',
        folder_path TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        deleted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS writings_updated ON writings(deleted, updated);
      CREATE TABLE IF NOT EXISTS writing_folders(
        path TEXT PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- schema_version 49：论文结构建模（structure 域）。
      -- 权威口径：篇目/写作模型 = 文件；标签/类型/闭包/锚点 = 表（下面这些表）+ md 镜像。
      -- structure_reports 是**派生索引**：删掉可整体重建，不承载唯一数据。
      CREATE TABLE IF NOT EXISTS structure_reports(
        slug TEXT PRIMARY KEY,
        document_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '',
        year TEXT NOT NULL DEFAULT '',
        venue TEXT NOT NULL DEFAULT '',
        boundary TEXT NOT NULL DEFAULT 'single',
        status TEXT NOT NULL DEFAULT 'ok',
        low_decomposability INTEGER NOT NULL DEFAULT 0,
        article_score INTEGER,
        slot_count INTEGER NOT NULL DEFAULT 0,
        revision TEXT NOT NULL DEFAULT '',
        parser_version TEXT NOT NULL DEFAULT '',
        origin TEXT NOT NULL DEFAULT 'agent',
        agent_name TEXT NOT NULL DEFAULT '',
        generated_on TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        new_type TEXT NOT NULL DEFAULT '',
        file_stamp TEXT NOT NULL DEFAULT '',
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS structure_reports_doc ON structure_reports(document_id);
      CREATE INDEX IF NOT EXISTS structure_reports_status ON structure_reports(status);

      -- 标签库（权威；只累积不删，归并走闭包映射表）
      CREATE TABLE IF NOT EXISTS structure_tags(
        label TEXT PRIMARY KEY,
        first_report TEXT NOT NULL DEFAULT '',
        first_on TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        note TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- 标签疑似对与裁决（权威）：decision '' / merged / independent
      CREATE TABLE IF NOT EXISTS structure_tag_pairs(
        pair_key TEXT PRIMARY KEY,
        a TEXT NOT NULL,
        b TEXT NOT NULL,
        evidence TEXT NOT NULL DEFAULT '',
        suggested_on TEXT NOT NULL DEFAULT '',
        decision TEXT NOT NULL DEFAULT '',
        decided_on TEXT NOT NULL DEFAULT '',
        round INTEGER NOT NULL DEFAULT 0
      );

      -- 类型库（权威；只记当前类型，演化走闭包映射）
      CREATE TABLE IF NOT EXISTS structure_types(
        name TEXT PRIMARY KEY,
        definition TEXT NOT NULL DEFAULT '',
        merged_from TEXT NOT NULL DEFAULT '[]',
        subsyntax TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'candidate',
        report_count INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- 闭包映射（权威；永远单跳：行数 = 出现过的原始类型数，只改右值不追加行）
      CREATE TABLE IF NOT EXISTS structure_type_map(
        original TEXT PRIMARY KEY,
        current TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- 归一演化日志（append-only；只审计，不参与压平计算）
      CREATE TABLE IF NOT EXISTS structure_type_map_log(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        original TEXT NOT NULL,
        from_type TEXT NOT NULL DEFAULT '',
        to_type TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- 锚点样本（权威；只增，同 id 冲突拒写）
      CREATE TABLE IF NOT EXISTS structure_anchors(
        id TEXT PRIMARY KEY,
        report_slug TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '',
        year TEXT NOT NULL DEFAULT '',
        venue TEXT NOT NULL DEFAULT '',
        text_type TEXT NOT NULL,
        score INTEGER NOT NULL,
        rationale TEXT NOT NULL,
        anchor_on TEXT NOT NULL,
        recorded_by TEXT NOT NULL DEFAULT '',
        entry_ref TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- 写作模型索引（派生；文件为权威，版本只增不改）
      CREATE TABLE IF NOT EXISTS structure_models(
        id TEXT PRIMARY KEY,
        type_name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'type',
        version INTEGER NOT NULL,
        path TEXT NOT NULL,
        sample_size INTEGER NOT NULL DEFAULT 0,
        generated_on TEXT NOT NULL DEFAULT '',
        UNIQUE(type_name, kind, version)
      );

      -- 待审 / 失败待办（权威；同 source 只留最新）
      CREATE TABLE IF NOT EXISTS structure_pending(
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        stage TEXT NOT NULL,
        error TEXT NOT NULL DEFAULT '',
        payload TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 1,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS structure_pending_source ON structure_pending(source);

      -- 检索索引（派生，P1 建表 + reindex 填充，search 仍以文件扫描为准）。
      -- 与 chunks_fts 同一 tokenizer；中文两字词 trigram 不好用，等库大到需要再切。
      CREATE VIRTUAL TABLE IF NOT EXISTS structure_fts USING fts5(
        slug UNINDEXED, kind UNINDEXED, path UNINDEXED, head, body, tokenize='trigram'
      );

      -- schema_version 55：论证建模（P1 探索性最小切片，实例层）。
      -- 每篇文献一条论证记录（锚定原文的环节/命题/材料/问题）；payload 为 ArgumentRecord JSON。
      -- 只保存本机，不进 agent 取用面；类型簇/路线归纳（P2/P3）尚未实现。
      CREATE TABLE IF NOT EXISTS argument_records(
        document_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'candidate',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_records_status ON argument_records(status);

      -- schema_version 56：论证建模 P2 类型层（探索性）。只做环节类型簇（kind='step'）：
      -- 候选由“归纳候选簇”或页面创建产生，经人审为受控；成员指向 (documentId, stepId)。
      -- 只存本机；路线（P3）与 agent 取用仍未实现。
      CREATE TABLE IF NOT EXISTS argument_clusters(
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'step',
        name TEXT NOT NULL,
        definition TEXT NOT NULL DEFAULT '',
        inclusion TEXT NOT NULL DEFAULT '',
        exclusion TEXT NOT NULL DEFAULT '',
        profile TEXT NOT NULL DEFAULT '{}',
        scope TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'candidate',
        version INTEGER NOT NULL DEFAULT 1,
        aliases TEXT NOT NULL DEFAULT '[]',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS argument_cluster_members(
        cluster_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(cluster_id, document_id, step_id)
      );
      CREATE TABLE IF NOT EXISTS argument_cluster_log(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cluster_id TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_clusters_status ON argument_clusters(status);

      -- schema_version 57：论证建模 P3 路线层（探索性）。论证路线存 JSON 列（节点引用类型簇、
      -- 边含 AND/OR/SEQ 等自由语义、材料/批评性问题/失效点/条件/证据）。只存本机，不建 agent 取用表。
      CREATE TABLE IF NOT EXISTS argument_routes(
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        definition TEXT NOT NULL DEFAULT '',
        question_type TEXT NOT NULL DEFAULT '',
        target_type TEXT NOT NULL DEFAULT '',
        scope TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'candidate',
        quality TEXT NOT NULL DEFAULT 'recordOnly',
        version INTEGER NOT NULL DEFAULT 1,
        nodes TEXT NOT NULL DEFAULT '[]',
        edges TEXT NOT NULL DEFAULT '[]',
        materials TEXT NOT NULL DEFAULT '[]',
        critical_questions TEXT NOT NULL DEFAULT '[]',
        failure_modes TEXT NOT NULL DEFAULT '[]',
        conditions TEXT NOT NULL DEFAULT '[]',
        evidence TEXT NOT NULL DEFAULT '{}',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_routes_status ON argument_routes(status);

      -- schema_version 58：论证建模健壮性。argument_tasks 持久化抽取/归纳任务（重启后
      -- running 会被标记中断）；argument_record_history 在重新抽取时归档旧记录（只增）。
      CREATE TABLE IF NOT EXISTS argument_tasks(
        task_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        document_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'running',
        stage TEXT NOT NULL DEFAULT 'load',
        done INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 1,
        error TEXT NOT NULL DEFAULT '',
        created_cluster_ids TEXT NOT NULL DEFAULT '[]',
        created_route_ids TEXT NOT NULL DEFAULT '[]',
        resumable INTEGER NOT NULL DEFAULT 0,
        adaptive_splits INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_tasks_status ON argument_tasks(status, kind);
      CREATE TABLE IF NOT EXISTS argument_record_history(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        archived TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_record_history_doc ON argument_record_history(document_id, archived);

      -- schema_version 62：长文分段抽取的可恢复检查点（仅 extract 任务；按 task_id 一份、只存已完成分段）。
      -- 不通过公开 task 状态 API 暴露 plan/segments 内容；任务完成/失败后清理。
      CREATE TABLE IF NOT EXISTS argument_extract_checkpoints(
        task_id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        revision TEXT NOT NULL DEFAULT '',
        parser_version TEXT NOT NULL DEFAULT '',
        max_input_chars INTEGER NOT NULL DEFAULT 36000,
        prompt_version TEXT NOT NULL DEFAULT '',
        replace_existing INTEGER NOT NULL DEFAULT 0,
        plan_json TEXT NOT NULL,
        segments_json TEXT NOT NULL,
        root_plan_json TEXT NOT NULL DEFAULT '',
        pending_json TEXT NOT NULL DEFAULT '[]',
        adaptive_json TEXT NOT NULL DEFAULT '[]',
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      -- schema_version 59：P3 收口。论证路线每次更新前归档旧版本（只增），支持页面历史查看/恢复；
      -- 不存用户原文，仅路线结构/文字。
      CREATE TABLE IF NOT EXISTS argument_route_history(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        route_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        action TEXT NOT NULL DEFAULT '',
        payload TEXT NOT NULL,
        archived TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_route_history_route ON argument_route_history(route_id, id);

      -- schema_version 60：P3 质量/留出验证记录。可推荐需当前路线内容有 passed 的留出验证与库主采纳；
      -- content_key 是路线内容指纹，路线语义改动后旧评估自动失效（保留历史记录）。
      CREATE TABLE IF NOT EXISTS argument_route_evaluations(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        route_id TEXT NOT NULL,
        route_version INTEGER NOT NULL,
        content_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        decision TEXT NOT NULL,
        holdout_papers INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL,
        evaluator TEXT NOT NULL DEFAULT '',
        report_id INTEGER,
        evidence_source TEXT NOT NULL DEFAULT 'manual',
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS argument_route_eval_route ON argument_route_evaluations(route_id, content_key, kind);

      -- schema_version 61：路线自动验证报告 + 库主复核闭环（报告绑定路线内容指纹）。
      CREATE TABLE IF NOT EXISTS argument_route_validation_reports(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        route_id TEXT NOT NULL,
        route_version INTEGER NOT NULL,
        content_key TEXT NOT NULL,
        threshold_version TEXT NOT NULL,
        decision TEXT NOT NULL,
        closure_status TEXT NOT NULL,
        report_json TEXT NOT NULL,
        generated_by TEXT NOT NULL DEFAULT '',
        review_status TEXT NOT NULL DEFAULT 'pending',
        review_note TEXT NOT NULL DEFAULT '',
        reviewed_by TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS argument_route_validation_report_route
        ON argument_route_validation_reports(route_id, content_key, id);
`;
