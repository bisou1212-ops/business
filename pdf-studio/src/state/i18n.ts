import { get, useStore } from './store'

// key: [Korean, English]
const M = {
  home: ['홈', 'Home'], insert: ['삽입', 'Insert'], annotate: ['주석', 'Annotate'], pagesTab: ['페이지', 'Pages'], tools: ['도구', 'Tools'],
  file: ['파일', 'File'], history: ['편집', 'Edit'], view: ['보기', 'View'], markup: ['텍스트 표시', 'Text markup'], draw: ['그리기', 'Drawing'],
  arrange: ['정리', 'Arrange'], addPages: ['추가', 'Add'], output: ['내보내기', 'Export'], protection: ['보안', 'Security'], find: ['찾기', 'Find'], app: ['프로그램', 'App'],
  new: ['새 문서', 'New'], open: ['열기', 'Open'], save: ['저장', 'Save'], saveAs: ['다른 이름으로', 'Save as'],
  print: ['인쇄', 'Print'], printTitle: ['인쇄', 'Print'], printPages: ['인쇄할 페이지', 'Pages to print'], printAll: ['전체', 'All'], printCurrent: ['현재 페이지 ({0})', 'Current page ({0})'], printSelected: ['선택한 페이지 ({0}개)', 'Selected pages ({0})'],
  paper: ['용지', 'Paper'], paperOriginal: ['원본 페이지 크기', 'Same as page'], printHint: ['용지보다 큰 페이지만 줄여서 인쇄합니다. 프린터, 매수, 양면은 다음 창에서 고릅니다.', 'Only pages larger than the paper are shrunk. Choose printer, copies and duplex in the next window.'],
  printCount: ['{0}쪽을 인쇄합니다.', '{0} pages will be printed.'], continueNext: ['계속', 'Continue'], preparingPrint: ['인쇄 준비 중', 'Preparing to print'], printFailed: ['인쇄를 준비하지 못했습니다. ({0})', 'Could not prepare printing. ({0})'],
  undo: ['실행 취소', 'Undo'], redo: ['다시 실행', 'Redo'], select: ['선택', 'Select'], hand: ['손', 'Hand'], search: ['검색', 'Search'],
  editText: ['텍스트 편집', 'Edit text'], hintEditText: ['고칠 글자를 클릭하세요. 글꼴, 크기, 색은 그대로 이어집니다.', 'Click the text to change. Its font, size and colour carry on.'],
  docFonts: ['문서의 글꼴', 'Fonts in the document'], appFonts: ['기본 글꼴', 'Built-in fonts'], sansBold: ['고딕 굵게', 'Sans bold'], serifBold: ['명조 굵게', 'Serif bold'], italic: ['기울임', 'Italic'], tracking: ['자간 (%)', 'Letter spacing (%)'],
  anchorLeft: ['왼쪽 끝 고정', 'Keep left edge'], anchorCenter: ['가운데 고정', 'Keep centre'], anchorRight: ['오른쪽 끝 고정', 'Keep right edge'], textProps: ['글자 속성', 'Text properties'],
  resetLine: ['원래대로', 'Restore original'], deleteLine: ['줄 삭제', 'Delete line'], done: ['완료', 'Done'], wholeLine: ['줄 전체에 적용', 'Applies to the line'], onSelection: ['선택한 글자에 적용', 'Applies to the selection'], alreadyBold: ['원래 굵은 글꼴입니다', 'The font itself is bold'], alreadyItalic: ['원래 기울어진 글꼴입니다', 'The font itself is italic'],
  substituted: ['원래 글꼴에 없어 비슷한 글꼴로 넣은 글자: {0}', 'Not in the original font, set in a similar one: {0}'], findFont: ['이 컴퓨터에서 원래 글꼴 찾기', 'Look for the font on this computer'], fontNotFound: ['이 컴퓨터에 {0} 글꼴이 없습니다.', '{0} is not installed on this computer.'],
  textNotEditable: ['이 글자는 글꼴 정보가 부족해 편집할 수 없습니다.', 'This text cannot be edited: the file lacks the font details.'], noTextHere: ['이 페이지에는 편집할 글자가 없습니다. 스캔한 이미지일 수 있습니다.', 'There is no text to edit on this page. It may be a scanned image.'], originalText: ['편집할 줄', 'Line to edit'],
  text: ['텍스트', 'Text'], image: ['이미지', 'Image'], signature: ['서명', 'Signature'],
  highlight: ['형광펜', 'Highlight'], underline: ['밑줄', 'Underline'], strikeout: ['취소선', 'Strikeout'], note: ['메모', 'Note'],
  rect: ['사각형', 'Rectangle'], ellipse: ['타원', 'Ellipse'], line: ['선', 'Line'], arrow: ['화살표', 'Arrow'], ink: ['펜', 'Pen'],
  rotateLeft: ['왼쪽 회전', 'Rotate left'], rotateRight: ['오른쪽 회전', 'Rotate right'], delete: ['삭제', 'Delete'], duplicate: ['복제', 'Duplicate'],
  moveUp: ['앞으로', 'Move up'], moveDown: ['뒤로', 'Move down'], blank: ['빈 페이지', 'Blank page'], insertFile: ['파일 삽입', 'Insert files'],
  extract: ['추출', 'Extract'], split: ['분할', 'Split'], protect: ['암호', 'Password'], unlock: ['편집 잠금 해제', 'Unlock editing'],
  dark: ['어두운 테마', 'Dark theme'], light: ['밝은 테마', 'Light theme'], language: ['English', '한국어'], about: ['정보', 'About'],
  thumbs: ['페이지 패널', 'Page panel'], inspector: ['속성 패널', 'Properties'], fitWidth: ['너비 맞춤', 'Fit width'], fitPage: ['페이지 맞춤', 'Fit page'],
  zoomIn: ['확대', 'Zoom in'], zoomOut: ['축소', 'Zoom out'], prevPage: ['이전 페이지', 'Previous page'], nextPage: ['다음 페이지', 'Next page'],
  close: ['닫기', 'Close'], cancel: ['취소', 'Cancel'], ok: ['확인', 'OK'], page: ['페이지', 'Page'], menu: ['메뉴', 'Menu'],
  properties: ['속성', 'Properties'], color: ['색', 'Color'], fill: ['채우기', 'Fill'], none: ['없음', 'None'], thickness: ['두께', 'Thickness'], opacity: ['불투명도', 'Opacity'],
  font: ['글꼴', 'Font'], sans: ['고딕', 'Sans'], serif: ['명조', 'Serif'], size: ['크기', 'Size'], bold: ['굵게', 'Bold'], align: ['정렬', 'Align'],
  left: ['왼쪽', 'Left'], center: ['가운데', 'Center'], right: ['오른쪽', 'Right'], position: ['위치와 크기 (pt)', 'Position and size (pt)'], content: ['내용', 'Content'],
  document: ['문서', 'Document'], pageCount: ['페이지 수', 'Pages'], pageSize: ['페이지 크기', 'Page size'], fileSecurity: ['암호 보호', 'Password'], on: ['사용', 'On'], off: ['사용 안 함', 'Off'],
  objectsOnPage: ['이 페이지에 추가한 항목', 'Added on this page'], nothingAdded: ['추가한 항목이 없습니다.', 'Nothing added yet.'],
  hintSelect: ['추가한 항목을 클릭하면 여기에서 속성을 바꿀 수 있습니다.', 'Click something you added to change it here.'],
  hintMarkup: ['표시할 글자를 드래그하세요.', 'Drag across the text to mark.'], hintDraw: ['페이지 위에서 드래그해 그리세요.', 'Drag on the page to draw.'],
  hintText: ['글을 넣을 곳을 클릭하세요.', 'Click where the text should go.'], hintNote: ['메모를 붙일 곳을 클릭하세요.', 'Click where the note should go.'],
  hintPlace: ['놓을 곳을 클릭하세요. Esc로 취소합니다.', 'Click where it should go. Esc cancels.'],
  emptyTitle: ['PDF를 여기에 끌어다 놓으세요', 'Drop PDF files here'], emptyBody: ['파일은 이 컴퓨터 안에서만 처리됩니다. 여러 파일을 함께 열 수 있습니다.', 'Files are processed on this computer only. You can open several at once.'],
  openPdf: ['PDF 열기', 'Open PDF'], newBlank: ['새 문서 만들기', 'Create new document'], dropHere: ['놓으면 파일을 엽니다', 'Drop to open'],
  loading: ['여는 중', 'Opening'], saving: ['저장 중', 'Saving'], verifying: ['저장할 파일 검사 중', 'Checking the file'], working: ['처리 중', 'Working'],
  saved: ['저장했습니다: {0}', 'Saved: {0}'], saveFailed: ['저장하지 못했습니다. 기존 파일은 그대로입니다. ({0})', 'Could not save. Existing files are unchanged. ({0})'],
  verifyFailed: ['저장할 파일이 검사를 통과하지 못해 저장을 중단했습니다. ({0})', 'The file failed its check, so nothing was saved. ({0})'],
  openFailed: ['{0}: 열 수 없습니다. PDF가 아니거나 손상된 파일입니다.', '{0}: could not be opened. It is damaged or not a PDF.'],
  imageFailed: ['{0}: 이미지를 읽을 수 없습니다.', '{0}: could not read this image.'], failed: ['작업하지 못했습니다. ({0})', 'That did not work. ({0})'],
  untitled: ['새 문서', 'Untitled'], editedSuffix: ['_편집', '_edited'], extractSuffix: ['_추출', '_extract'],
  overwriteTitle: ['원본 파일을 덮어쓸까요?', 'Replace the original file?'], overwriteBody: ['{0}은(는) 처음에 연 원본입니다. 덮어쓰면 되돌릴 수 없습니다.', '{0} is the file you originally opened. Replacing it cannot be undone.'], overwrite: ['원본 덮어쓰기', 'Replace original'],
  unsavedTitle: ['저장하지 않고 닫을까요?', 'Close without saving?'], unsavedBody: ['{0}의 변경 내용이 사라집니다.', 'Changes to {0} will be lost.'], discard: ['저장 안 함', "Don't save"],
  signedTitle: ['전자서명이 있는 문서입니다', 'This document is digitally signed'], signedBody: ['편집해서 저장한 파일에서는 기존 전자서명이 무효가 됩니다. 원본은 바뀌지 않습니다.', 'The saved copy will no longer have a valid signature. The original is not changed.'], continueSave: ['계속 저장', 'Save anyway'],
  signedStatus: ['전자서명 있음', 'Signed'], lockedStatus: ['편집 잠김', 'Editing locked'], protectedStatus: ['암호 보호', 'Protected'],
  lockedOpen: ['작성자가 편집이나 인쇄를 제한한 문서라 편집할 수 없습니다. 권한 암호를 알면 도구 탭에서 잠금을 해제할 수 있습니다.', 'The author restricted editing or printing, so it cannot be edited. Unlock it from the Tools tab if you have the permissions password.'],
  lockedInsert: ['{0}: 편집이 제한된 문서라 페이지를 가져올 수 없습니다.', '{0}: editing is restricted, so its pages cannot be inserted.'],
  unlocked: ['편집 잠금을 해제했습니다. 저장한 파일에는 기존 권한 제한이 적용되지 않습니다.', 'Editing unlocked. Files you save will not carry the old restrictions.'],
  passwordTitle: ['암호를 입력하세요', 'Enter the password'], passwordBody: ['{0}은(는) 암호로 보호되어 있습니다.', '{0} is password protected.'], ownerBody: ['{0}의 권한 암호를 입력하세요.', 'Enter the permissions password for {0}.'], passwordWrong: ['암호가 맞지 않습니다.', 'That password is not correct.'], password: ['암호', 'Password'], passwordAgain: ['암호 확인', 'Repeat password'], passwordMismatch: ['두 암호가 다릅니다.', 'The passwords do not match.'],
  protectTitle: ['열기 암호 설정', 'Password to open'], protectBody: ['다음 저장부터 적용됩니다(AES-256). 암호를 잊으면 파일을 열 수 없습니다.', 'Applied from the next save (AES-256). The file cannot be opened if you forget it.'], removePassword: ['암호 제거', 'Remove password'], setPassword: ['암호 설정', 'Set password'],
  passwordSet: ['다음 저장부터 암호가 적용됩니다.', 'The password applies from the next save.'], passwordRemoved: ['다음 저장부터 암호 없이 저장됩니다.', 'The next save will have no password.'],
  splitTitle: ['문서 분할', 'Split document'], splitEvery: ['일정한 페이지 수로', 'Every few pages'], splitRanges: ['범위 지정', 'By ranges'], pagesPerFile: ['파일당 페이지 수', 'Pages per file'], ranges: ['범위 (쉼표마다 파일 하나)', 'Ranges (one file per comma)'], splitResult: ['파일 {0}개가 만들어집니다.', '{0} files will be created.'], badRange: ['1부터 {0} 사이의 범위를 입력하세요. 예: 1-3, 4, 5-8', 'Enter ranges between 1 and {0}, for example 1-3, 4, 5-8'], splitDone: ['파일 {0}개를 저장했습니다.', '{0} files saved.'],
  signTitle: ['서명 만들기', 'Create signature'], signBody: ['아래에 서명하세요. 손글씨 모양을 넣는 기능이며 인증서 기반 전자서명은 아닙니다.', 'Sign below. This adds a drawn signature, not a certificate-based digital signature.'], clear: ['지우기', 'Clear'], place: ['문서에 넣기', 'Place on page'],
  noSelection: ['먼저 표시할 글자를 드래그해 선택하세요. 스캔한 문서에는 선택할 글자가 없을 수 있습니다.', 'Drag across some text first. Scanned pages may have no selectable text.'],
  missingChars: ['글꼴에 없어 표시되지 않는 문자: {0}', 'Not in the font, will not appear: {0}'],
  lastPage: ['모든 페이지를 삭제할 수는 없습니다.', 'You cannot delete every page.'],
  searchPlaceholder: ['문서에서 찾기', 'Find in document'], noResults: ['결과 없음', 'No results'], next: ['다음', 'Next'], prev: ['이전', 'Previous'], searching: ['검색 중', 'Searching'],
  selected: ['{0}개 선택', '{0} selected'], renderFailed: ['이 페이지를 표시할 수 없습니다.', 'This page cannot be displayed.'],
  aboutBody: ['오프라인 PDF 편집기. 파일을 외부로 보내지 않습니다.', 'Offline PDF editor. Files never leave this computer.'], shortcuts: ['단축키', 'Shortcuts'], notePlaceholder: ['메모 내용', 'Note text'], edited: ['수정됨', 'Edited'],
  keysList: ['Ctrl+O 열기 / Ctrl+S 저장 / Ctrl+Shift+S 다른 이름으로 저장 / Ctrl+P 인쇄 / Ctrl+Z 실행 취소 / Ctrl+Y 다시 실행 / Ctrl+F 검색 / Ctrl+휠 확대·축소 / Ctrl+0 너비 맞춤 / Delete 삭제 / V 선택 / H 손 / E 텍스트 편집 / T 텍스트 / Esc 취소', 'Ctrl+O open / Ctrl+S save / Ctrl+Shift+S save as / Ctrl+P print / Ctrl+Z undo / Ctrl+Y redo / Ctrl+F find / Ctrl+wheel zoom / Ctrl+0 fit width / Delete remove / V select / H hand / E edit text / T text / Esc cancel'],
} satisfies Record<string, [string, string]>

export type Key = keyof typeof M
const pick = (lang: string, key: Key, args: (string | number)[]) =>
  args.reduce<string>((s, a, i) => s.replace(`{${i}}`, () => String(a)), M[key][lang === 'ko' ? 0 : 1])

export const tr = (key: Key, ...args: (string | number)[]) => pick(get().lang, key, args)
export function useT() {
  const lang = useStore((s) => s.lang)
  return (key: Key, ...args: (string | number)[]) => pick(lang, key, args)
}
