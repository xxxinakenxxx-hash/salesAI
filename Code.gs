const CONFIG = {
  OPENAI_API_KEY_PROPERTY: 'OPENAI_API_KEY',
  OPENAI_MODEL_PROPERTY: 'OPENAI_MODEL',
  DEFAULT_OPENAI_MODEL: 'gpt-4.1-mini',
  INPUT_LIMIT: 2000,
  SHEETS: {
    DEAL_RECORDS: 'deal_records',
    USER_MASTER: 'user_master',
    CUSTOMER_MASTER: 'customer_master',
    ERROR_LOG: 'error_log'
  },
  STATUS: {
    OK: 'OK',
    NEEDS_REVIEW: '要確認',
    MATCHED: '照合済',
    UNMATCHED: '未照合'
  }
};

const HEADERS = {
  deal_records: [
    'record_id',
    'created_at',
    'branch_name',
    'user_email',
    'user_name',
    'customer_id',
    'customer_name',
    'customer_match_status',
    'customer_type',
    'deal_theme',
    'deal_content',
    'todo_item',
    'todo_deadline',
    'original_text',
    'extract_status'
  ],
  user_master: ['email', 'user_fullname', 'branch_name', 'active_flag'],
  customer_master: ['customer_id', 'customer_name', 'aliases', 'customer_type', 'active_flag'],
  error_log: ['error_id', 'occurred_at', 'user_email', 'error_type', 'error_message', 'input_text', 'resolved_flag']
};

function doGet() {
  const template = HtmlService.createTemplateFromFile('Index');
  template.bootstrapJson = JSON.stringify(getBootstrap());
  return template
    .evaluate()
    .setTitle('営業メモAI')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getBootstrap() {
  try {
    const user = getCurrentUser();
    return {
      ok: true,
      user: {
        email: user.email,
        name: user.user_fullname,
        branchName: user.branch_name
      }
    };
  } catch (error) {
    return {
      ok: false,
      message: error.message
    };
  }
}

function setupSpreadsheet() {
  const spreadsheet = SpreadsheetApp.getActive();
  Object.keys(HEADERS).forEach((sheetName) => {
    const sheet = getOrCreateSheet_(spreadsheet, sheetName);
    const headers = HEADERS[sheetName];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#f0f4f8');
    sheet.autoResizeColumns(1, headers.length);
  });
  applyDataValidation_(spreadsheet);
  return {
    ok: true,
    spreadsheetUrl: spreadsheet.getUrl(),
    sheets: Object.keys(HEADERS)
  };
}

function submitMemo(payload) {
  const inputText = String((payload && payload.text) || '').trim();
  if (!inputText) {
    throw new Error('商談内容を入力してください。');
  }
  if (inputText.length > CONFIG.INPUT_LIMIT) {
    throw new Error(`入力は${CONFIG.INPUT_LIMIT}文字以内にしてください。`);
  }

  const user = getCurrentUser();
  try {
    const extracted = analyzeWithOpenAI_(inputText);
    const normalizedRecords = normalizeExtractedRecords_(extracted, inputText);
    const customerMaster = loadCustomerMaster_();
    const rows = normalizedRecords.map((record, index) => {
      const customerMatch = matchCustomer_(record.customer_name, customerMaster);
      const customerName = customerMatch.customer ? customerMatch.customer.customer_name : record.customer_name;
      const customerType = customerMatch.customer && customerMatch.customer.customer_type
        ? customerMatch.customer.customer_type
        : record.customer_type;
      const extractStatus = computeExtractStatus_(record, customerMatch);
      return {
        record_id: buildRecordId_(index + 1),
        created_at: new Date(),
        branch_name: user.branch_name,
        user_email: user.email,
        user_name: user.user_fullname,
        customer_id: customerMatch.customer ? customerMatch.customer.customer_id : '',
        customer_name: customerName,
        customer_match_status: customerMatch.customer ? CONFIG.STATUS.MATCHED : CONFIG.STATUS.UNMATCHED,
        customer_type: customerType || '',
        deal_theme: record.deal_theme || '',
        deal_content: record.deal_content || '',
        todo_item: record.todo_item || '',
        todo_deadline: record.todo_deadline || '',
        original_text: inputText,
        extract_status: extractStatus
      };
    });

    appendDealRecords_(rows);
    return {
      ok: true,
      count: rows.length,
      records: rows.map((row) => ({
        customerName: row.customer_name || '顧客名未抽出',
        matchStatus: row.customer_match_status,
        theme: row.deal_theme || '案件テーマ未抽出',
        todo: row.todo_item || ''
      }))
    };
  } catch (error) {
    logError_('SUBMIT_MEMO_ERROR', error, user.email, inputText);
    throw new Error('保存に失敗しました。入力内容は端末に残っています。管理者に連絡してください。');
  }
}

function getCurrentUser() {
  const email = Session.getActiveUser().getEmail();
  if (!email) {
    throw new Error('Google Workspaceアカウントでログインしてからアクセスしてください。');
  }
  const users = readSheetObjects_(CONFIG.SHEETS.USER_MASTER);
  const matched = users.find((user) =>
    normalizeKey_(user.email) === normalizeKey_(email) && String(user.active_flag || '') === '有効'
  );
  if (!matched) {
    throw new Error(`利用者マスタに登録されていないか、無効なユーザーです: ${email}`);
  }
  return {
    email,
    user_fullname: matched.user_fullname || email,
    branch_name: matched.branch_name || ''
  };
}

function analyzeWithOpenAI_(inputText) {
  const apiKey = PropertiesService.getScriptProperties().getProperty(CONFIG.OPENAI_API_KEY_PROPERTY);
  if (!apiKey) {
    throw new Error('OPENAI_API_KEYがスクリプトプロパティに設定されていません。');
  }
  const model = PropertiesService.getScriptProperties().getProperty(CONFIG.OPENAI_MODEL_PROPERTY)
    || CONFIG.DEFAULT_OPENAI_MODEL;
  const prompt = buildExtractionPrompt_(inputText);
  const response = UrlFetchApp.fetch('https://api.openai.com/v1/responses', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    payload: JSON.stringify({
      model,
      input: [
        {
          role: 'system',
          content: 'You extract Japanese sales memo text into strict JSON. Return JSON only.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'sales_memo_records',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              records: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    customer_name: { type: 'string' },
                    customer_type: { type: 'string' },
                    deal_theme: { type: 'string' },
                    deal_content: { type: 'string' },
                    todo_item: { type: 'string' },
                    todo_deadline: { type: 'string' }
                  },
                  required: [
                    'customer_name',
                    'customer_type',
                    'deal_theme',
                    'deal_content',
                    'todo_item',
                    'todo_deadline'
                  ]
                }
              }
            },
            required: ['records']
          }
        }
      }
    }),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status < 200 || status >= 300) {
    throw new Error(`OpenAI API error: ${status} ${body}`);
  }
  const parsed = JSON.parse(body);
  const outputText = extractResponseText_(parsed);
  if (!outputText) {
    throw new Error('OpenAI APIの応答からJSONを取得できませんでした。');
  }
  return JSON.parse(outputText);
}

function buildExtractionPrompt_(inputText) {
  return [
    '次の営業メモを「顧客 × 案件テーマ」単位のrecords配列に分割してください。',
    '',
    'ルール:',
    '- 複数顧客が混在する場合は顧客ごとに分割する。',
    '- 同一顧客で複数の案件テーマがある場合は案件テーマごとに分割する。',
    '- 同一話題内の複数商品名やSKUだけでは分割しない。',
    '- 顧客名、業態、案件テーマ、商談内容、宿題、期限を抽出する。',
    '- 不明な項目は空文字にする。',
    '- 期限は「急ぎ」「来月」「3/25」など入力表現をそのまま残し、日付変換しない。',
    '- records以外のキーは返さない。',
    '',
    '営業メモ:',
    inputText
  ].join('\n');
}

function extractResponseText_(responseJson) {
  if (responseJson.output_text) {
    return responseJson.output_text;
  }
  const output = responseJson.output || [];
  for (const item of output) {
    const content = item.content || [];
    for (const part of content) {
      if (part.type === 'output_text' && part.text) {
        return part.text;
      }
      if (part.text) {
        return part.text;
      }
    }
  }
  return '';
}

function normalizeExtractedRecords_(extracted, inputText) {
  const records = extracted && Array.isArray(extracted.records) ? extracted.records : [];
  if (!records.length) {
    return [{
      customer_name: '',
      customer_type: '',
      deal_theme: '',
      deal_content: inputText,
      todo_item: '',
      todo_deadline: ''
    }];
  }
  return records.map((record) => ({
    customer_name: cleanText_(record.customer_name),
    customer_type: cleanText_(record.customer_type),
    deal_theme: cleanText_(record.deal_theme),
    deal_content: cleanText_(record.deal_content),
    todo_item: cleanText_(record.todo_item),
    todo_deadline: cleanText_(record.todo_deadline)
  }));
}

function loadCustomerMaster_() {
  return readSheetObjects_(CONFIG.SHEETS.CUSTOMER_MASTER)
    .filter((row) => String(row.active_flag || '') === '有効')
    .map((row) => ({
      customer_id: row.customer_id || '',
      customer_name: row.customer_name || '',
      aliases: splitAliases_(row.aliases || ''),
      customer_type: row.customer_type || ''
    }));
}

function matchCustomer_(rawName, customers) {
  const normalizedRaw = normalizeCustomerName_(rawName);
  if (!normalizedRaw) {
    return { customer: null };
  }
  for (const customer of customers) {
    const candidates = [customer.customer_name].concat(customer.aliases);
    if (candidates.some((candidate) => normalizeCustomerName_(candidate) === normalizedRaw)) {
      return { customer };
    }
  }
  for (const customer of customers) {
    const candidates = [customer.customer_name].concat(customer.aliases);
    if (candidates.some((candidate) => {
      const normalizedCandidate = normalizeCustomerName_(candidate);
      return normalizedCandidate && (
        normalizedRaw.includes(normalizedCandidate) || normalizedCandidate.includes(normalizedRaw)
      );
    })) {
      return { customer };
    }
  }
  return { customer: null };
}

function computeExtractStatus_(record, customerMatch) {
  if (!record.customer_name || !record.deal_theme || !record.deal_content || !customerMatch.customer) {
    return CONFIG.STATUS.NEEDS_REVIEW;
  }
  return CONFIG.STATUS.OK;
}

function appendDealRecords_(rows) {
  if (!rows.length) {
    return;
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEETS.DEAL_RECORDS);
  const headers = HEADERS.deal_records;
  const values = rows.map((row) => headers.map((header) => row[header]));
  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, values.length, headers.length).setValues(values);

  const backgrounds = rows.map((row) => headers.map((header) => {
    const isMissingRequiredAiField = ['customer_name', 'deal_theme', 'deal_content'].includes(header) && !row[header];
    const isUnmatchedCustomer = header === 'customer_match_status' && row.customer_match_status === CONFIG.STATUS.UNMATCHED;
    return row.extract_status === CONFIG.STATUS.NEEDS_REVIEW && (isMissingRequiredAiField || isUnmatchedCustomer)
      ? '#ffcccc'
      : '#ffffff';
  }));
  sheet.getRange(startRow, 1, values.length, headers.length).setBackgrounds(backgrounds);
}

function readSheetObjects_(sheetName) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(sheetName);
  if (!sheet) {
    throw new Error(`${sheetName} シートが見つかりません。setupSpreadsheetを実行してください。`);
  }
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < 2 || lastColumn < 1) {
    return [];
  }
  const values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  const headers = values.shift().map((value) => String(value).trim());
  return values
    .filter((row) => row.some((cell) => cell !== ''))
    .map((row) => headers.reduce((object, header, index) => {
      object[header] = row[index];
      return object;
    }, {}));
}

function getOrCreateSheet_(spreadsheet, sheetName) {
  return spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);
}

function applyDataValidation_(spreadsheet) {
  const activeRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['有効', '無効'], true)
    .build();
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList([CONFIG.STATUS.OK, CONFIG.STATUS.NEEDS_REVIEW], true)
    .build();
  const matchRule = SpreadsheetApp.newDataValidation()
    .requireValueInList([CONFIG.STATUS.MATCHED, CONFIG.STATUS.UNMATCHED], true)
    .build();

  spreadsheet.getSheetByName(CONFIG.SHEETS.USER_MASTER).getRange('D2:D').setDataValidation(activeRule);
  spreadsheet.getSheetByName(CONFIG.SHEETS.CUSTOMER_MASTER).getRange('E2:E').setDataValidation(activeRule);
  spreadsheet.getSheetByName(CONFIG.SHEETS.DEAL_RECORDS).getRange('H2:H').setDataValidation(matchRule);
  spreadsheet.getSheetByName(CONFIG.SHEETS.DEAL_RECORDS).getRange('O2:O').setDataValidation(statusRule);
}

function buildRecordId_(sequence) {
  return `${Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss')}-${String(sequence).padStart(3, '0')}`;
}

function logError_(type, error, email, inputText) {
  try {
    const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEETS.ERROR_LOG);
    if (!sheet) {
      return;
    }
    sheet.appendRow([
      `ERR-${Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss')}`,
      new Date(),
      email || '',
      type,
      error && error.message ? error.message : String(error),
      String(inputText || '').slice(0, 200),
      '未対応'
    ]);
  } catch (loggingError) {
    console.error(loggingError);
  }
}

function splitAliases_(aliases) {
  return String(aliases || '')
    .split(/[,\n、]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function cleanText_(value) {
  return String(value || '').trim();
}

function normalizeKey_(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeCustomerName_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[　\s]/g, '')
    .replace(/[㈱]/g, '株式会社')
    .replace(/株式会社/g, '')
    .replace(/有限会社/g, '')
    .replace(/合同会社/g, '')
    .replace(/[・･\-.]/g, '')
    .trim();
}
