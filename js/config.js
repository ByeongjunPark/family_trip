// 사이트 기본 설정
// API_URL: Apps Script 웹 앱 배포 URL (https://script.google.com/macros/s/.../exec)
//   여기는 비워두고 GitHub 저장소 변수(Settings → Secrets and variables → Actions → Variables)에
//   API_URL 을 등록하면 배포할 때 자동으로 채워집니다 (.github/workflows/pages.yml).
//   비어 있으면 연결 안내 화면이 나옵니다. 가족 비밀번호는 구글시트 settings 탭에서 관리합니다.
window.FT_CONFIG = {
  API_URL: '',
  // Google Maps 장소 검색용 브라우저 키 (GitHub 변수 GOOGLE_MAPS_KEY 로 주입, HTTP 리퍼러 제한 필수). 없으면 무료 대체 검색 사용
  GOOGLE_MAPS_KEY: '',
  SITE_TITLE: '우리 가족 여행 기록',
  SHEET_URL: 'https://docs.google.com/spreadsheets/d/1n9WLSVfhzwt358LfOpwxzAdKYgGlSGibBOPFJeuQ3XI/edit',
};
