import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

export function getFileExtension(filename: string): string {
  return filename.split('.').pop()?.toLowerCase() ?? ''
}

export function isPdf(filename: string): boolean {
  return getFileExtension(filename) === 'pdf'
}

export function isImage(filename: string): boolean {
  return ['jpg', 'jpeg', 'png', 'bmp', 'tiff', 'tif', 'gif'].includes(
    getFileExtension(filename)
  )
}

export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function parsePageRange(input: string, total: number): number[] {
  const pages: number[] = []
  const parts = input.split(',').map((p) => p.trim())

  for (const part of parts) {
    if (part.includes('-')) {
      const [start, end] = part.split('-').map(Number)
      if (!isNaN(start) && !isNaN(end)) {
        for (let i = start; i <= Math.min(end, total); i++) {
          if (i >= 1 && !pages.includes(i)) pages.push(i)
        }
      }
    } else {
      const n = Number(part)
      if (!isNaN(n) && n >= 1 && n <= total && !pages.includes(n)) {
        pages.push(n)
      }
    }
  }

  return pages.sort((a, b) => a - b)
}
