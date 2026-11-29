// 方形轨迹上的八个固定点。亮暗两层共用宿主帧时钟，帧序列只计算一次。
const points = [[0,0],[5,0],[10,0],[10,5],[10,10],[5,10],[0,10],[0,5]];
export const activityDots = points.map(([x,y], index) => {
  const frames = points.map((_, step) => (step - index + 8) % 8 < 3 ? '•' : ' ');
  const dimFrames = frames.map(frame => frame === '•' ? ' ' : '•');
  return {x, y, frames, dimFrames};
});
