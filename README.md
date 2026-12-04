# discord-proto-mcp

An MCP server limited to **one Discord forum channel**. Made for reading game design posts, asking questions in them, and reporting builds back.

Discord 포럼 채널 **하나만** 다루는 MCP 서버입니다. 포럼의 게임 기획 글을 읽고, 질문과 결과를 댓글로 남깁니다.

## 도구

| 도구 | 하는 일 |
|---|---|
| `list_posts` | 글 목록 (태그, 마지막 활동 시각으로 거르기) |
| `read_post` | 글과 댓글을 오래된 순으로 읽기, 첨부 링크 |
| `create_post` | 새 글 만들기 (같은 제목이 있으면 거부) |
| `reply_post` | 댓글 달기 (2000자 초과 시 나눠 보냄) |
| `edit_message` | 봇이 쓴 글 본문 · 댓글 수정 |
| `check_updates` | 처리하지 않은 새 댓글, 처리 뒤 수정 · 삭제된 댓글 보기 |
| `mark_handled` | 댓글을 처리함으로 기록 (이 PC에만 저장, 본문은 저장 안 함) |
| `mark_applied` | 적용이 끝난 댓글에 ✅ 반응 달기 |
| `set_post_tag` | 진행 상태 태그 바꾸기 (다른 태그는 유지) |

글 삭제, DM, 채널이나 역할 관리 기능은 없습니다.

## 안전 장치

- 설정한 포럼 밖의 채널과 글은 거부합니다.
- 알림은 `mention_names`나 `mention_user_ids`에 적은 사람에게만 갑니다. `@everyone`과 역할 멘션은 울리지 않습니다.
- 전송 결과를 알 수 없을 때 다시 보내지 않습니다.
- Gateway에 접속하지 않고 REST만 사용합니다.
- 글 내용은 지시가 아닌 자료로 다루라는 안내를 함께 반환합니다.

## 준비

1. Discord 개발자 포털에서 봇을 만들고 **Message Content Intent**를 켭니다.
2. 봇을 서버에 초대하고 포럼에 권한을 줍니다: 채널 보기, 메시지 기록 보기, 게시물 만들기, 스레드에서 메시지 보내기, 반응 추가하기, 스레드 관리(태그 변경용).
3. 포럼에 상태 태그를 만듭니다. 기본값은 `기획`, `질문 중`, `제작 중`, `플레이 가능`, `판정 완료`입니다.
4. Node.js 22 이상에서 빌드합니다.

```sh
npm ci
npm run build
cp .env.example .env   # 토큰과 포럼 ID 입력
```

5. MCP 클라이언트에 등록합니다.

```sh
claude mcp add --scope user discord-proto -- node /path/to/discord-proto-mcp/dist/src/index.js
```

## 설정

| 환경 변수 | 내용 |
|---|---|
| `DISCORD_BOT_TOKEN` | 봇 토큰 (필수) |
| `DISCORD_FORUM_ID` | 포럼 채널 ID (필수) |
| `DISCORD_STATUS_TAGS` | 상태 태그, 쉼표로 구분 |
| `DISCORD_STATE_FILE` | 처리 기록 파일 (기본값 `.state/handled-포럼ID.json`) |
| `DISCORD_MEMBERS` | 이름으로 멘션할 사람, `이름:사용자ID`를 쉼표로 구분 |

`DISCORD_MEMBERS`에 등록한 사람은 `mention_names`에 이름을 적어 멘션합니다. 본문의 `@이름`이 멘션으로 바뀌고, 본문에 없으면 맨 앞에 붙습니다. 사용자 ID는 Discord 개발자 모드를 켜고 사람을 우클릭해 복사합니다. 설정을 바꾸면 서버를 다시 시작해야 합니다.

## 테스트

```sh
npm test
```

## License

MIT
