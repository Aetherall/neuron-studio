const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function spring(value, velocity, target, deltaTime, frequency = 11) {
  deltaTime = clamp(deltaTime, 0, 0.05);
  const displacement = value - target;
  const decay = Math.exp(-frequency * deltaTime);
  const motion = (velocity + frequency * displacement) * deltaTime;
  return {
    value: target + (displacement + motion) * decay,
    velocity: (velocity - frequency * motion) * decay,
  };
}

export { clamp, spring };
