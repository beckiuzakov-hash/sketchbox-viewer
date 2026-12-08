import { useEffect, useRef, useState } from 'react';

export function useCoverFlowMotion(initial: number) {
  const [position, setPosition] = useState(initial);
  const animation = useRef({ position: initial, speed: 0, frame: 0, target: initial });
  const stop = () => {
    const motion = animation.current;
    cancelAnimationFrame(motion.frame);
    motion.frame = 0;
    motion.speed = 0;
  };
  useEffect(() => () => cancelAnimationFrame(animation.current.frame), []);

  function place(target: number) {
    stop();
    animation.current.position = target;
    setPosition(target);
  }

  function animate(target: number) {
    const motion = animation.current;
    motion.target = target;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      place(target);
      return;
    }
    if (motion.frame) return;
    let timestamp = performance.now();
    const update = (now: number) => {
      const dt = Math.min(.035, (now - timestamp) / 1000);
      timestamp = now;
      motion.speed += ((motion.target - motion.position) * 190 - motion.speed * 25) * dt;
      motion.position += motion.speed * dt;
      if (Math.abs(motion.target - motion.position) < .002 && Math.abs(motion.speed) < .015) {
        motion.position = motion.target;
        motion.speed = 0;
        motion.frame = 0;
      } else motion.frame = requestAnimationFrame(update);
      setPosition(motion.position);
    };
    motion.frame = requestAnimationFrame(update);
  }

  return { position, animation, animate, place };
}
