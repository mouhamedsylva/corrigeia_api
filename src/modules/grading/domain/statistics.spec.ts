import { successRate, summarize } from './statistics.js';

describe('summarize', () => {
  it('handles an empty class', () => {
    expect(summarize([])).toEqual({
      count: 0,
      mean: null,
      median: null,
      min: null,
      max: null,
    });
  });

  it('computes mean, median, min and max', () => {
    expect(summarize([12, 8, 15.5, 10])).toEqual({
      count: 4,
      mean: 11.38,
      median: 11,
      min: 8,
      max: 15.5,
    });
  });

  it('takes the middle value for an odd count', () => {
    expect(summarize([3, 1, 2]).median).toBe(2);
  });
});

describe('successRate', () => {
  it('is the average share of points obtained', () => {
    expect(successRate([2, 1, 0, 1], 2)).toBe(0.5);
  });
  it('counts negative points as zero', () => {
    expect(successRate([-1, 1], 1)).toBe(0.5);
  });
  it('is null without graded copies', () => {
    expect(successRate([], 2)).toBeNull();
  });
});
