import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart,
  type ChartOptions,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js'
import { formatMoney } from '../lib/format'

// Register only the chart pieces we use, so the bundle stays small.
Chart.register(ArcElement, BarElement, CategoryScale, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip)

const font = { family: '"Segoe UI", system-ui, sans-serif' }
const axisColor = '#788493'

export const chartColors = {
  blue: '#2865b0',
  blueFill: 'rgba(40, 101, 176, .08)',
  bar: '#91a7c0',
  palette: ['#2865b0', '#8495a8', '#b0bbc7', '#a76e19', '#b94b48', '#5c8d77'],
}

const compactMoney = (value: string | number) => Number(value).toLocaleString('en-US', { notation: 'compact' })

export const monthlySpendOptions: ChartOptions<'line'> = {
  maintainAspectRatio: false,
  interaction: { intersect: false, mode: 'index' },
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => formatMoney(ctx.parsed.y) } } },
  scales: {
    x: { grid: { display: false }, border: { display: false }, ticks: { color: axisColor, font: { ...font, size: 10 } } },
    y: {
      beginAtZero: true,
      border: { display: false },
      grid: { color: '#edf0f3', drawTicks: false },
      ticks: { color: axisColor, padding: 8, font: { ...font, size: 9 }, callback: compactMoney },
    },
  },
}

export const vendorSpendOptions: ChartOptions<'bar'> = {
  maintainAspectRatio: false,
  indexAxis: 'y',
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => formatMoney(ctx.parsed.x) } } },
  scales: {
    x: {
      beginAtZero: true,
      border: { display: false },
      grid: { color: '#edf0f3', drawTicks: false },
      ticks: { color: axisColor, padding: 8, font: { ...font, size: 9 }, callback: compactMoney },
    },
    y: { grid: { display: false }, border: { display: false }, ticks: { color: axisColor, autoSkip: false, font: { ...font, size: 10 } } },
  },
}

export const flagsOptions: ChartOptions<'doughnut'> = {
  maintainAspectRatio: false,
  cutout: '68%',
  plugins: {
    legend: {
      position: 'bottom',
      labels: { color: '#596676', boxWidth: 8, boxHeight: 8, padding: 11, usePointStyle: true, pointStyle: 'circle', font: { ...font, size: 9 } },
    },
  },
}
