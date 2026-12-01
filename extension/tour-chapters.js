const player = document.querySelector('video');
const lessons = [...document.querySelectorAll('button[data-clip]')];
const next = document.getElementById('continue');
const autoplay = document.getElementById('autoplay-next');
let current = 0;

function title(lesson) {
  return lesson.lastChild.textContent.trim();
}

function playLesson(index) {
  current = index;
  const lesson = lessons[index];
  player.poster = 'media/' + lesson.dataset.poster + '.jpg';
  player.src = 'media/' + lesson.dataset.clip + '.mp4';
  player.setAttribute('aria-label', title(lesson));
  for (const button of lessons) button.setAttribute('aria-pressed', String(button === lesson));
  const following = lessons[index + 1];
  next.hidden = !following;
  if (following) next.textContent = 'Next · ' + title(following) + ' →';
  player.play().catch(() => {
    // Native controls remain available when the browser requires a user gesture.
  });
}

lessons.forEach((lesson, index) => lesson.addEventListener('click', () => playLesson(index)));
next.addEventListener('click', () => playLesson(current + 1));
player.addEventListener('ended', () => {
  if (autoplay.checked && current + 1 < lessons.length) playLesson(current + 1);
});
