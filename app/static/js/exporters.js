(function (window) {
  "use strict";

function escapeMarkdown(text) {
  if (!text || typeof text !== "string") return "";
  return text
    .replaceAll("\\", String.raw`\\`)
    .replaceAll("\r\n", " ")
    .replaceAll("\n", " ")
    .replaceAll("\r", " ")
    .replaceAll("<", String.raw`\<`)
    .replaceAll(">", String.raw`\>`)
    .replaceAll("[", String.raw`\[`)
    .replaceAll("]", String.raw`\]`)
    .replaceAll("(", String.raw`\(`)
    .replaceAll(")", String.raw`\)`)
    .replaceAll("|", String.raw`\|`)
    .replaceAll("#", String.raw`\#`)
    .replaceAll("`", String.raw`\``)
    .replaceAll("*", String.raw`\*`)
    .replaceAll("_", String.raw`\_`);
}

function formatExportNotesSuffix(notesText) {
  if (!notesText) return "";
  const label = window.i18n.t("export_notes_label");
  return ` – *${label}:* ${notesText}`;
}

function getPlayerPlacementHandledTag(handled) {
  return window.i18n.t(handled ? "export_tag_handled" : "export_tag_open");
}

function getExportHandledLabel(handled, isFull = false) {
  return window.workshopSummary.formatHandledLabel(handled, isFull ? "export_full" : "export");
}

function getExportConflictLabel(isConflict) {
  return window.workshopSummary.formatConsensusLabel(isConflict, "export");
}

/**
 * Exporters Module for Cutover Application.
 * Consolidated Markdown and JSON exports for players, facilitators, and offline merge.
 * (Jira CSV exports have been completely decommissioned in favor of clean Markdown & JSON).
 */

function _formatSingleExportNote(n) {
  if (!n) return "";
  if (typeof n === "string") return escapeMarkdown(n.trim());
  const prio = n.priority ? `[${escapeMarkdown(n.priority)}] ` : "";
  const owner = n.owner ? `[${escapeMarkdown(n.owner)}] ` : "";
  const author = (n.author || n.player) ? `[${escapeMarkdown(n.author || n.player)}] ` : "";
  const text = escapeMarkdown(n.text || "");
  return `${prio}${owner}${author}${text}`.trim();
}

function formatNotesForExport(notes) {
  if (!notes) return "";
  if (typeof notes === "string") return escapeMarkdown(notes.trim());
  if (Array.isArray(notes)) {
    return notes.map(_formatSingleExportNote).filter(Boolean).join("\n- ");
  }
  if (typeof notes === "object") {
    return Object.values(notes).map(v => escapeMarkdown(typeof v === "string" ? v : JSON.stringify(v))).join("\n");
  }
  return escapeMarkdown(String(notes));
}

function _resolveExportStorageKey(scopeKey) {
  if (!scopeKey) return null;
  if (scopeKey.startsWith("cutover_fac_exported_") || scopeKey.startsWith("cutover_exported_")) {
    return scopeKey;
  }
  if (scopeKey.startsWith("cutover_fac_")) {
    return "cutover_fac_exported_" + scopeKey.slice("cutover_fac_".length);
  }
  return "cutover_exported_" + scopeKey;
}

function downloadBlob(content, filename, mimeType = "text/markdown;charset=utf-8;", scopeKey = null) {
  const now = Date.now();
  if (window.utils?.storage) {
    window.utils.storage.setSession("cutover_exported", "true");
    window.utils.storage.set("cutover_last_export_time", String(now), window.utils.RETENTION_MS);
    const resolvedKey = _resolveExportStorageKey(scopeKey);
    if (resolvedKey) {
      window.utils.storage.set(resolvedKey, String(now), window.utils.RETENTION_MS);
    }
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function _formatSinglePlayerCardMarkdown(cItem, idx, cardMap, lang) {
  const display = window.workshopSummary.resolveCardDisplay(cItem, cardMap, lang);
  const title = escapeMarkdown(display.title);
  const desc = escapeMarkdown(display.description);
  const isHandled = getExportHandledLabel(cItem.handled);
  const notesFormatted = formatNotesForExport(cItem.notes);

  let itemMd = `### ${idx + 1}. [${isHandled}] #${escapeMarkdown(String(display.id))} ${title}\n`;
  const hasCat = Boolean(display.card?.category || display.card?.category_name);
  const catDisplay = escapeMarkdown(hasCat ? display.categoryLabel : window.i18n.t("export_cat_none"));
  itemMd += window.i18n.t("export_md_category", { category: catDisplay });
  itemMd += window.i18n.t("export_md_description", { description: desc });
  if (notesFormatted) {
    itemMd += window.i18n.t("export_md_notes_comments");
    itemMd += `- ${notesFormatted.replaceAll("\n", "\n  ")}\n`;
  }
  itemMd += `\n`;
  return itemMd;
}

function _formatPlayerBucketMarkdown(bucketName, bucketCards, cardMap, lang) {
  const safeBucketName = escapeMarkdown(bucketName);
  let bMd = window.i18n.t("export_md_bucket_heading", { bucket: safeBucketName, count: bucketCards.length });
  if (bucketCards.length === 0) {
    bMd += window.i18n.t("export_md_bucket_empty");
    return bMd;
  }
  bucketCards.forEach((cItem, idx) => {
    bMd += _formatSinglePlayerCardMarkdown(cItem, idx, cardMap, lang);
  });
  bMd += `---\n\n`;
  return bMd;
}

function _formatPlayerUnassignedMarkdown(unassigned, cardMap, lang) {
  if (!unassigned || unassigned.length === 0) return "";
  let md = window.i18n.t("export_md_unassigned_heading", { count: unassigned.length });
  unassigned.forEach((cItem) => {
    const display = window.workshopSummary.resolveCardDisplay(cItem, cardMap, lang);
    const title = escapeMarkdown(display.title);
    const hasCat = Boolean(display.card?.category || display.card?.category_name);
    const catDisplay = escapeMarkdown(hasCat ? display.categoryLabel : "");
    const statusIcon = cItem.handled ? " [✓]" : "";
    const notesFormatted = formatNotesForExport(cItem.notes);
    md += `- **#${escapeMarkdown(String(display.id))} ${title}** (${catDisplay})${statusIcon}\n`;
    if (notesFormatted) {
      md += `  - ${notesFormatted.replaceAll("\n- ", "\n  - ")}\n`;
    }
  });
  md += `\n---\n\n`;
  return md;
}

function _formatPlayerOtherCardNotesMarkdown(playerPkg, buckets, triage, unassigned, cardMap, lang) {
  if (!playerPkg?.notes || typeof playerPkg.notes !== "object") return "";
  const includedCardIds = new Set();
  buckets.forEach(bName => {
    (triage[bName] || []).forEach(c => includedCardIds.add(String(c.id)));
  });
  unassigned.forEach(c => includedCardIds.add(String(c.id)));

  const otherCardNotes = [];
  Object.keys(playerPkg.notes).forEach(cid => {
    if (!includedCardIds.has(String(cid))) {
      const nList = playerPkg.notes[cid];
      if (Array.isArray(nList) && nList.length > 0) {
        otherCardNotes.push({ id: cid, notes: nList });
      }
    }
  });

  if (otherCardNotes.length === 0) return "";
  let md = window.i18n.t("export_md_other_notes_heading", { count: otherCardNotes.length });
  otherCardNotes.forEach(item => {
    const display = window.workshopSummary.resolveCardDisplay(
      item.id,
      window.workshopSummary.buildCardMap(Object.values(cardMap), window.cardComponent?.globalCardsRegistry),
      lang
    );
    const title = escapeMarkdown(display.title);
    const hasCat = Boolean(display.card?.category || display.card?.category_name);
    const catDisplay = escapeMarkdown(hasCat ? display.categoryLabel : "");
    const notesFormatted = formatNotesForExport(item.notes);
    const catSuffix = catDisplay ? `(${catDisplay})` : "";
    md += `- **#${escapeMarkdown(String(item.id))} ${title}** ${catSuffix}\n`;
    if (notesFormatted) {
      md += `  - ${notesFormatted.replaceAll("\n- ", "\n  - ")}\n`;
    }
  });
  md += `\n---\n\n`;
  return md;
}

function _formatActionItemsTableMarkdown(actionNotes, cardMap, lang) {
  if (!Array.isArray(actionNotes) || actionNotes.length === 0) return "";
  const prioritized = actionNotes.filter(n => n && (n.priority || n.owner));
  if (prioritized.length === 0) return "";

  const pWeight = Object.assign(Object.create(null), { P1: 1, P2: 2, P3: 3 });
  const PRIORITY_LABELS = Object.assign(Object.create(null), { P1: "▲ P1", P2: "◆ P2", P3: "● P3" });
  prioritized.sort((a, b) => {
    const wa = Object.hasOwn(pWeight, a.priority) ? pWeight[a.priority] : 99;
    const wb = Object.hasOwn(pWeight, b.priority) ? pWeight[b.priority] : 99;
    return wa - wb;
  });

  let md = window.i18n.t("export_md_action_items_heading");
  md += window.i18n.t("export_md_action_items_table_header");

  prioritized.forEach(item => {
    const display = window.workshopSummary.resolveCardDisplay(item.cardId, cardMap, lang);
    const cTitle = escapeMarkdown(display.card?.title ? display.title : `#${item.cardId}`);
    const prioIcon = Object.hasOwn(PRIORITY_LABELS, item.priority) ? PRIORITY_LABELS[item.priority] : "-";
    const cleanText = escapeMarkdown((item.text || "").replaceAll(/[\r\n]+/g, " ").trim());
    const owner = escapeMarkdown(item.owner || "-");
    const author = escapeMarkdown(item.author || item.player || "-");
    md += `| ${prioIcon} | #${escapeMarkdown(String(item.cardId))} ${cTitle} | ${cleanText} | ${owner} | ${author} |\n`;
  });
  md += `\n---\n\n`;
  return md;
}

function exportPlayerMarkdown(playerPkg) {
  if (!playerPkg) return;
  const lang = window.workshopSummary.resolveLanguage();
  const playerName = playerPkg.player_name || window.i18n.t("common_player_label");
  const groupName = playerPkg.group_name || window.i18n.t("common_group_word");
  const gameName = playerPkg.game_name || window.i18n.t("export_default_workshop_name");
  const safeGameName = escapeMarkdown(gameName);
  const safePlayerName = escapeMarkdown(playerName);
  const safeGroupName = escapeMarkdown(groupName);
  const buckets = playerPkg.buckets || [];
  const triage = playerPkg.triage || {};
  const cards = playerPkg.cards || [];
  const cardMap = window.workshopSummary.buildCardMap(cards);

  let md = window.i18n.t("export_player_md_title", { gameName: safeGameName });
  md += window.i18n.t("export_player_md_meta", {
    player: safePlayerName,
    group: safeGroupName,
    date: window.workshopSummary.formatLocalizedDate(null, lang)
  });

  const playerActionNotes = window.workshopSummary.collectActionItems(playerPkg, { mode: "player" });
  md += _formatActionItemsTableMarkdown(playerActionNotes, cardMap, lang);

  // Triaged Buckets
  buckets.forEach((bucketName) => {
    md += _formatPlayerBucketMarkdown(bucketName, triage[bucketName] || [], cardMap, lang);
  });

  const unassigned = triage["unassigned"] || [];
  md += _formatPlayerUnassignedMarkdown(unassigned, cardMap, lang);
  md += _formatPlayerOtherCardNotesMarkdown(playerPkg, buckets, triage, unassigned, cardMap, lang);

  const safePlayerClean = String(playerName || "player").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeFileName = `${gameName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${safePlayerClean}_report.md`;
  const scopeKey = window.dnd?.getStorageKey?.()
    || (playerPkg?.game_id ? `cutover_state_${playerPkg.game_id}_${playerPkg.player_id || "player"}` : null);
  downloadBlob(md, safeFileName, "text/markdown;charset=utf-8;", scopeKey);
}

function _formatFacilitatorExecutiveSummary(totalThreats, handledCount, handledPct, conflictCount, consensusPct, totalNotesCount) {
  return window.i18n.t("export_exec_summary_md", {
    totalThreats,
    handledCount,
    handledPct,
    conflictCount,
    consensusPct,
    totalNotesCount
  });
}

function _formatThreatPlacementsMarkdown(placements) {
  if (!placements || placements.length === 0) return "";
  let md = window.i18n.t("export_md_player_placements");
  placements.forEach(p => {
    md += `- **${escapeMarkdown(p.player)}** (${escapeMarkdown(p.group)}): **${escapeMarkdown(p.bucket)}** ${p.handled ? '✓' : ''}\n`;
  });
  return md;
}

function _formatThreatNotesMarkdown(notes) {
  if (!notes || notes.length === 0) return "";
  let md = window.i18n.t("export_md_player_notes");
  notes.forEach(n => {
    md += `- [${escapeMarkdown(n.player)}] ${escapeMarkdown(n.text)}\n`;
  });
  return md;
}

function _formatThreatMasterNotesMarkdown(masterNotes, facName) {
  if (!masterNotes || masterNotes.length === 0) return "";
  let md = window.i18n.t("export_md_fac_notes");
  masterNotes.forEach(mn => {
    md += `- [${escapeMarkdown(mn.author || facName)}] ${escapeMarkdown(mn.text)}\n`;
  });
  return md;
}

function _formatFacilitatorThreatItemMarkdown(th, idx, cardMap, lang, facName) {
  const display = window.workshopSummary.resolveCardDisplay(th.card || th.id, cardMap, lang);
  const title = escapeMarkdown(display.title);
  const statusText = getExportHandledLabel(th.isMasterHandled, true);
  const consensusText = getExportConflictLabel(th.isConflict);

  let md = `### ${idx + 1}. [${statusText}] #${escapeMarkdown(String(th.id))} ${title}\n`;
  const catDisplay = escapeMarkdown(display.categoryLabel);
  md += window.i18n.t("export_md_category", { category: catDisplay });
  md += window.i18n.t("export_md_consensus_short", { consensus: consensusText });

  md += _formatThreatPlacementsMarkdown(th.placements);
  md += _formatThreatNotesMarkdown(th.playerNotes || th.notes);
  md += _formatThreatMasterNotesMarkdown(th.masterNotes, facName);
  md += `\n---\n\n`;
  return md;
}

function _formatPlayerGroupBreakdownMarkdown(p, rawBuckets, bucketLookup, cardMap, lang) {
  const safePlayerName = escapeMarkdown(p.player_name || "");
  let md = window.i18n.t("export_md_player_heading", { player: safePlayerName });
  const tstate = p.triage_state || {};
  const placements = tstate.placements || {};
  const orders = tstate.orders || {};
  const handled = tstate.handled || {};
  const notes = tstate.notes || {};

  rawBuckets.forEach(b => {
    const bName = escapeMarkdown(bucketLookup.resolveLabel(b));
    let bCards = (orders[b.id] || []).filter(cid => (placements[cid] || b.id) === b.id);
    if (bCards.length === 0) {
      bCards = Object.keys(placements).filter(cid => placements[cid] === b.id);
    }
    if (bCards.length === 0) return;

    md += `##### ${bName} (${bCards.length})\n`;
    bCards.forEach(cid => {
      const display = window.workshopSummary.resolveCardDisplay(cid, cardMap, lang);
      const title = escapeMarkdown(display.card?.title ? display.title : `#${cid}`);
      const isH = window.workshopSummary.isCardHandledInMap(handled, cid) ? "✓" : "○";
      const rawNotes = notes[cid];
      const notesText = formatNotesForExport(rawNotes);
      md += `- **[${isH}] #${escapeMarkdown(String(cid))} ${title}**${formatExportNotesSuffix(notesText)}\n`;
    });
    md += `\n`;
  });
  return md;
}

function _formatFacilitatorGroupsMarkdown(groups, playerList, rawBuckets, bucketLookup, cardMap, lang) {
  let md = window.i18n.t("export_md_groups_heading");
  (groups || []).forEach(group => {
    const safeGroupName = escapeMarkdown(group.name || "");
    const safeCats = (group.categories || []).map(c => escapeMarkdown(c)).join(", ");
    md += window.i18n.t("export_md_group_heading", { group: safeGroupName });
    md += window.i18n.t("export_md_group_categories", { categories: safeCats || window.i18n.t("common_filter_all") });

    const groupPlayers = playerList.filter(p => p.group_name === group.name);
    if (groupPlayers.length === 0) {
      md += window.i18n.t("export_md_group_no_players");
      return;
    }
    groupPlayers.forEach(p => {
      md += _formatPlayerGroupBreakdownMarkdown(p, rawBuckets, bucketLookup, cardMap, lang);
    });
    md += `---\n\n`;
  });
  return md;
}

function _formatFacilitatorReportHeader(gameName, facName, groupsCount, playersCount, lang) {
  const safeGameName = escapeMarkdown(gameName);
  const safeFacName = escapeMarkdown(facName);
  const title = window.i18n.t("export_fac_md_title", { gameName: safeGameName });
  const meta = window.i18n.t("export_fac_md_meta", {
    facilitator: safeFacName,
    date: window.workshopSummary.formatLocalizedDate(null, lang),
    groups: groupsCount,
    players: playersCount
  });
  return title + meta;
}

function exportFacilitatorMarkdown(gameState, allCards) {
  if (!gameState) return;
  const lang = window.workshopSummary.resolveLanguage();
  const gameName = gameState.game_name || window.i18n.t("export_default_workshop_name");
  const rawBuckets = gameState.buckets || [];
  const playerList = gameState.player_progress || [];
  const masterState = gameState.master_state || {};

  const cardMap = window.workshopSummary.buildCardMap([
    ...(allCards || []),
    ...(gameState.deck_cards || []),
    ...(gameState.player_custom_cards || []),
    ...(masterState.custom_cards || [])
  ]);
  const bucketLookup = window.workshopSummary.buildBucketLookup(rawBuckets, lang);

  const facName = window.workshopSummary.resolveFacilitatorDisplayName(gameState);
  let md = _formatFacilitatorReportHeader(
    gameName, facName, (gameState.groups || []).length, playerList.length, lang
  );

  const threatsList = window.workshopSummary.aggregateWorkshopThreats(gameState, {
    mode: "live",
    lang,
    buckets: rawBuckets,
    cardRegistry: cardMap,
    facilitatorName: facName,
    includeAllDeckCards: false,
    includeOfflineFacNotes: true,
    sortById: true
  });
  const kpis = window.workshopSummary.computeWorkshopKpis(threatsList, {
    totalCards: threatsList.length,
    playerCount: playerList.length,
    buckets: rawBuckets
  });

  md += _formatFacilitatorExecutiveSummary(
    kpis.totalCards,
    kpis.handledCount,
    kpis.handledPct,
    kpis.conflictCount,
    kpis.consensusPct,
    kpis.totalNotesCount
  );

  const facActionNotes = window.workshopSummary.collectActionItems(gameState, {
    mode: "facilitator",
    aggregatedThreats: threatsList
  });
  md += _formatActionItemsTableMarkdown(facActionNotes, cardMap, lang);

  md += window.i18n.t("export_fac_md_register_heading");
  if (threatsList.length === 0) {
    md += window.i18n.t("export_fac_md_no_threats");
  } else {
    threatsList.forEach((th, idx) => {
      md += _formatFacilitatorThreatItemMarkdown(th, idx, cardMap, lang, facName);
    });
  }

  md += _formatFacilitatorGroupsMarkdown(gameState.groups, playerList, rawBuckets, bucketLookup, cardMap, lang);

  const facClean = facName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeFileName = `${gameName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${facClean}_master_report.md`;
  const scopeKey = gameState?.game_id ? `cutover_fac_exported_${gameState.game_id}` : null;
  downloadBlob(md, safeFileName, "text/markdown;charset=utf-8;", scopeKey);
}

function _formatMergedThreatMarkdown(th, idx, lang) {
  const allPlayersHandled = Array.isArray(th.placements) && th.placements.length > 0 && th.placements.every(p => p.handled);
  const isHandled = getExportHandledLabel(th.master_handled || allPlayersHandled);
  const consensus = getExportConflictLabel(th.is_conflict);
  const display = window.workshopSummary.resolveCardDisplay(th, null, lang);
  const titleStr = escapeMarkdown(th.title ? display.title : "");
  const catDisplay = escapeMarkdown(display.categoryLabel);

  let section = `## ${idx + 1}. [${isHandled}] #${escapeMarkdown(String(th.id))} ${titleStr}\n`;
  section += window.i18n.t("export_md_category", { category: catDisplay });
  section += window.i18n.t("export_md_consensus_short", { consensus });

  if (th.placements && th.placements.length > 0) {
    section += window.i18n.t("export_md_player_placements");
    th.placements.forEach(p => {
      section += `- ${escapeMarkdown(p.player)} (${escapeMarkdown(p.group)}): **${escapeMarkdown(p.bucket)}** ${getPlayerPlacementHandledTag(p.handled)}\n`;
    });
  }
  if (th.notes && th.notes.length > 0) {
    section += window.i18n.t("export_md_notes_comments");
    th.notes.forEach(n => {
      const author = n.player ? `[${escapeMarkdown(n.player)}] ` : "";
      section += `- ${author}${escapeMarkdown(n.text)}\n`;
    });
  }
  return `${section}\n---\n\n`;
}

function exportMergedMarkdown(mergedData) {
  if (!mergedData) return;
  const lang = window.workshopSummary.resolveLanguage();
  const gameName = mergedData.game_name || window.i18n.t("export_merged_default_name");
  const threats = mergedData.threats || [];
  const facName = window.workshopSummary.resolveFacilitatorDisplayName(mergedData);
  const safeGameName = escapeMarkdown(gameName);
  const safeFacName = escapeMarkdown(facName);
  const safePlayers = (mergedData.players || []).map(p => escapeMarkdown(p)).join(", ");

  let md = window.i18n.t("export_merged_md_title");
  md += window.i18n.t("export_merged_md_meta", {
    gameName: safeGameName,
    facilitator: safeFacName,
    date: window.workshopSummary.formatLocalizedDate(null, lang),
    players: safePlayers
  });

  const aggregated = window.workshopSummary.aggregateWorkshopThreats(mergedData, { mode: "merged", lang });
  const kpis = window.workshopSummary.computeWorkshopKpis(aggregated, {
    totalCards: aggregated.length,
    buckets: mergedData.buckets
  });

  md += _formatFacilitatorExecutiveSummary(
    kpis.totalCards,
    kpis.handledCount,
    kpis.handledPct,
    kpis.conflictCount,
    kpis.consensusPct,
    kpis.totalNotesCount
  );

  const mergedActionNotes = window.workshopSummary.collectActionItems(mergedData, { mode: "merged" });
  const mergedCardMap = window.workshopSummary.buildCardMap(threats);
  md += _formatActionItemsTableMarkdown(mergedActionNotes, mergedCardMap, lang);

  threats.forEach((th, idx) => {
    md += _formatMergedThreatMarkdown(th, idx, lang);
  });

  const safeFileName = `cutover_consolidated_report_${Date.now()}.md`;
  const scopeKey = "cutover_merge";
  downloadBlob(md, safeFileName, "text/markdown;charset=utf-8;", scopeKey);
}

function exportJson(data, filename, explicitScopeKey = null) {
  if (data && typeof data === "object") {
    data.schema_version = data.schema_version || "1.0";
  }
  let scopeKey = explicitScopeKey;
  if (!scopeKey) {
    if (data?.game_id && (data?.player_id || data?.player_token)) {
      scopeKey = window.dnd?.getStorageKey?.() || `cutover_state_${data.game_id}_${data.player_id || "player"}`;
    } else if (data?.game_id) {
      scopeKey = `cutover_fac_exported_${data.game_id}`;
    } else if (window.dnd?.getStorageKey) {
      scopeKey = window.dnd.getStorageKey();
    }
  }
  const jsonStr = JSON.stringify(data, null, 2);
  downloadBlob(jsonStr, filename, "application/json;charset=utf-8;", scopeKey);
}

window.exporters = {
  escapeMarkdown,
  exportPlayerMarkdown,
  exportFacilitatorMarkdown,
  exportMergedMarkdown,
  exportJson
};
})(window);
