// The machine-learning part of the AI. It learns online: it only ever trains
// on days whose outcome is already known, then predicts the next day.

const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

// Logistic regression trained one example at a time (AdaGrad, L2 penalty).
// Predicts the probability that the price is higher `horizon` days later.
export class OnlineLogistic {
  constructor(n, { rate = 0.05, l2 = 1e-3 } = {}) {
    this.w = new Array(n).fill(0);
    this.b = 0;
    this.g2 = new Array(n + 1).fill(1e-8);
    this.rate = rate;
    this.l2 = l2;
    this.seen = 0;
  }
  predict(x) {
    let z = this.b;
    for (let j = 0; j < x.length; j++) z += this.w[j] * x[j];
    return sigmoid(z);
  }
  update(x, y) {
    const err = this.predict(x) - y;
    for (let j = 0; j < x.length; j++) {
      const g = err * x[j] + this.l2 * this.w[j];
      this.g2[j] += g * g;
      this.w[j] -= (this.rate / Math.sqrt(this.g2[j])) * g;
    }
    this.g2[x.length] += err * err;
    this.b -= (this.rate / Math.sqrt(this.g2[x.length])) * err;
    this.seen++;
  }
  // How much each feature pushes today's prediction up (+) or down (-).
  contributions(x) {
    return x.map((v, j) => this.w[j] * v);
  }
}
