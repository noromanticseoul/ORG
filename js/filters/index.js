// 필터 목록. 새 필터는 같은 모양의 모듈을 만들어 여기에 한 줄 추가하면 된다.
// 기존 필터 코드는 고칠 필요가 없다.
//
// 필터 모듈의 모양:
//   id, number, name, ko
//   defaults()            기본 설정
//   sanitize(params)      저장된 설정을 검증해 안전한 값으로 돌려준다
//   label(params)         결과 화면에 보일 이름 (예: "PIXEL · CUSTOM")
//   render(ctx, W, H, drawSource, params, state)
//   panel(root, params, update)   개인화 UI
import pixel from './pixel.js';
import blur from './blur.js';
import soft from './softpixel.js';

export const FILTERS = [pixel, blur, soft];

/** 화면에 보일 슬롯 수. 아직 정의되지 않은 효과는 빈 슬롯으로 표시한다. */
export const SLOT_COUNT = 3;

export function getFilter(id) {
  return FILTERS.find((f) => f.id === id) || FILTERS[0];
}
