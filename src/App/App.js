function getDuckDbLogLevel(duckdb){
  let loglevel;
  const paramLoglevel = getSearchParams().loglevel;
  if (paramLoglevel){
    loglevel = duckdb.LogLevel[paramLoglevel];
    if (typeof loglevel !== 'number'){
      loglevel = duckdb.LogLevel[loglevel];
    }
  }
  return typeof loglevel === 'number' ? loglevel : duckdb.LogLevel.INFO;
}

// unused. for convenience/debugging
function duckDbRowToJSON(object){
  let pojo;
  if (typeof object.toJSON === 'function'){
    pojo = object.toJSON();
  }
  else {
    pojo = object;
  }
  return JSON.stringify(pojo, (key, value) => {
    if (value && value.constructor === BigInt){
      return parseFloat(value.toString());
    }
    else {
      return value;
    }
  }, 2);
}

function initDuckdbVersion(){
  if (!window.hueyDb) {
    return;
  }
  const connection = window.hueyDb.connection;
  const versionColumn = 'version';
  const apiColumn = 'api';
  const reservedWordsColumn = 'reserved_words';
  const columns = {
    "version()": versionColumn,
    "current_setting('duckdb_api')": apiColumn,
    "list( keyword_name )": reservedWordsColumn,
  };
  const selectListSql = Object.keys(columns).map(key => {
    return `${key} AS ${getQuotedIdentifier(columns[key])}`;
  }).join('\n,');
  let sql = `SELECT ${selectListSql}`;
  sql += `\nFROM duckdb_keywords()\nWHERE keyword_category != 'unreserved'`;
  const result = connection.query(sql)
  .then(resultset => {
    const row = resultset.get(0);
    const version = row[versionColumn];
    const api = row[apiColumn];
    const reservedWords = String( row[reservedWordsColumn] ).slice(1, -1).split(',');
    window.hueyDb.reservedWords = reservedWords;

    const duckdbVersionLabel = byId('duckdbVersionLabel');
    duckdbVersionLabel.textContent = `DuckDB ${version}, API: ${api}`;
    
    const duckdbAvatar = byId('duckdb-version-specific-avatar');
    const duckdbVersionParts = /v(\d+)\.(\d+).(\d)/.exec(version);
    duckdbAvatar.src = `https://duckdb.org/images/release-icons/${duckdbVersionParts[1]}.${duckdbVersionParts[2]}.0.svg`
  })
  .catch(error => {
    console.error(`Error fetching duckdb version info.`);
    console.error(error);
  })
}

// If the page is opened with a `?duckdb=<url>` query parameter, fetch the URL
// and register it as a DuckDB datasource so the user lands directly on the
// AttributeUi without going through the upload dialog. Used by tooling that
// pre-stages a project file (e.g. the dw-repl `dw open` workflow).
async function initUrlAutoLoad(){
  const params = getSearchParams();
  const rawUrl = params.duckdb;
  if (!rawUrl) {
    return;
  }
  if (!window.hueyDb || !window.hueyDb.duckdb || !window.hueyDb.instance) {
    console.warn('initUrlAutoLoad: hueyDb is not initialized; skipping ?duckdb= auto-load.');
    return;
  }
  const duckdb = window.hueyDb.duckdb;
  const instance = window.hueyDb.instance;
  // DuckDB-WASM's HTTP filesystem needs an absolute URL for the ATTACH call
  // (the browser resolves relative URLs for XHR HEAD/GET, but the WASM-internal
  // call doesn't have document-base context).
  const url = new URL(rawUrl, window.location.href).toString();

  let datasource;
  try {
    datasource = await DuckDbDataSource.createFromUrl(duckdb, instance, url);
    await datasource.registerFile();
    const tryResult = await datasource.tryAccess(100);
    if (!tryResult.success) {
      const reason = tryResult.lastAttempt && tryResult.lastAttempt.message
        ? tryResult.lastAttempt.message
        : 'datasource not accessible';
      throw new Error(reason);
    }
    datasourcesUi.addDatasource(datasource);
    // analyzeDatasource() asks the datasource for column metadata, which only
    // makes sense for relation-shaped datasources (single FILE/TABLE/VIEW).
    // DUCKDB/SQLITE datasources are *databases* — they expose multiple tables
    // and have no single relation. The DataSourcesUi tree handles their
    // table-expansion lazily; we just register the database here. The user
    // (or a follow-up auto-select feature) clicks a child table to query.
    const t = datasource.getType();
    if (t !== DuckDbDataSource.types.DUCKDB && t !== DuckDbDataSource.types.SQLITE) {
      await analyzeDatasource(datasource);
    }
    else {
      // Close the upload dialog (analyzeDatasource normally does this) so the
      // user lands on the populated Datasources tree, not the upload prompt.
      try { uploadUi.getDialog().close(); } catch (_) {}
      TabUi.setSelectedTab('#sidebar', '#datasourcesTab');
    }
  }
  catch (error) {
    if (datasource) {
      try { datasource.destroy(); } catch (_) {}
    }
    showErrorDialog({
      title: `Failed to auto-load DuckDB from ?duckdb=${url}`,
      description: error && error.message ? error.message : String(error)
    });
  }
}

async function analyzeDatasource(datasource){
  try {
    TabUi.setSelectedTab('#sidebar', '#attributesTab');
    clearSearch();
    uploadUi.getDialog().close();
    queryModel.setDatasource(datasource);
  }
  catch (error) {
    attributeUi.clear(false);
    const title = `Error reading datasource ${datasource.getId()}`;
    console.error(title);
    const description = error.message;
    console.error(error);
    showErrorDialog({
      title: title,
      description: description
    });
  }
}

function initExecuteQuery(){

  byId('runQueryButton').addEventListener('click', event => {
    pivotTableUi.updatePivotTableUi();
  });

  const autoRunQuery = byId('autoRunQuery');
  const settingsPath = ['querySettings', 'autoRunQuery'];
  autoRunQuery.checked = Boolean( settings.getSettings(settingsPath) );
  autoRunQuery.addEventListener('change', event => {
    const target = event.target;
    const checked = target.checked;
    settings.assignSettings('querySettings', {
      'autoRunQuery': checked
    });
    if (checked) {
      pivotTableUi.updatePivotTableUi();
    }
  });
}

function initApplication(){
  initDragableDialogs();
  initDuckdbVersion();
  initDataSourcesUi();
  initQueryModel();
  initExportDialog();
  initAttributeUi();
  initSearch();
  initFilterUi();
  initQueryUi();
  initPivotTableUi();
  initExecuteQuery();
  initPageStateManager();
  initUploadUi();
  initDatasourceSettingsDialog();
  initSessionCloner();
  initQuickQueryMenu();
  initDataSourceMenu();
  initPwa();

  const currentRoute = Routing.getCurrentRoute();
  if (currentRoute){
    pageStateManager.setPageState(currentRoute);
  }

  initUrlAutoLoad();

  bufferEvents(queryModel, 'change', (event, count) => {
    if (count !== undefined) {
      return;
    }

    console.log(`buffered Events, event:`);
    const eventData = event.eventData;
    console.log(eventData);

    let currentDatasourceCaption, datasource = queryModel.getDatasource();
    if (datasource) {
      currentDatasourceCaption = DataSourcesUi.getCaptionForDatasource(datasource);
    }
    else {
      currentDatasourceCaption = '';
    }
    const currentDatasource = byId('currentDatasource');
    currentDatasource.setAttribute('data-current-datasource', currentDatasourceCaption);
    currentDatasource.firstChild.data = currentDatasourceCaption;

    const title = ExportUi.generateExportTitle(queryModel);
    document.title = 'Huey - ' + title;

    Routing.updateRouteFromQueryModel(queryModel);
  }, null, 50);

  const tupleNumberFormatter = createNumberFormatter(0).format;
  pivotTableUi.addEventListener('updated', async event => {
    const eventData = event.eventData;
    const status = eventData.status;
    
    let numRowsTuples = '';
    let numColumnsTuples = '';
    
    switch (status) {
      case 'error':
        showErrorDialog(eventData.error);
        break;
      case 'success':
        const tupleCounts = eventData.tupleCounts;
        const cellsInfo = tupleCounts[QueryModel.AXIS_CELLS];

        numRowsTuples = tupleCounts[QueryModel.AXIS_ROWS];
        numRowsTuples = typeof numRowsTuples === 'number' ? tupleNumberFormatter(numRowsTuples) : '';
        if (cellsInfo.count > 1 && cellsInfo.axis === QueryModel.AXIS_ROWS) {
          numRowsTuples += ` × ${cellsInfo.count}`;
        }
        
        numColumnsTuples = tupleCounts[QueryModel.AXIS_COLUMNS];
        numColumnsTuples = typeof numColumnsTuples === 'number' ? tupleNumberFormatter(numColumnsTuples) : '';
        if (cellsInfo.count > 1 && cellsInfo.axis === QueryModel.AXIS_COLUMNS) {
          numColumnsTuples += ` × ${cellsInfo.count}`;
        }

        break;
    }
    byId('queryResultRowsInfo').textContent = numRowsTuples;
    byId('queryResultColumnsInfo').textContent = numColumnsTuples;
  });

  bufferEvents(pivotTableUi, 'busy', (event, count) => {
    if (count !== undefined) {
      return;
    }
    const busy = event.eventData.busy;
    const busyDialog = byId('visualizationProgressDialog');
    busyDialog[busy ? 'showModal' : 'close']();
  });

  initPostMessageInterface();
  if (postMessageInterface) {
    postMessageInterface.sendReadyMessage();
  }
}
