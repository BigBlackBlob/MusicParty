import { defineStore } from 'pinia'
import { ref } from 'vue'

/** The kinds of notification the shell renders. */
export type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface ToastOptions {
  title?: string
  message: string
  type?: ToastType
  duration?: number
}

export interface Toast {
  id: number
  title: string
  message: string
  type: ToastType
  duration: number
}

export const useToastStore = defineStore('toast', () => {
  const toasts = ref<Toast[]>([])
  let idCounter = 0

  const add = (options: ToastOptions): void => {
    const id = idCounter++
    const toast: Toast = {
      id,
      title: options.title || 'SYSTEM NOTICE',
      message: options.message,
      type: options.type || 'info',
      duration: options.duration || 3000,
    }

    toasts.value.push(toast)

    if (toast.duration > 0) {
      setTimeout(() => {
        remove(id)
      }, toast.duration)
    }
  }

  const remove = (id: number): void => {
    const index = toasts.value.findIndex(t => t.id === id)
    if (index !== -1) toasts.value.splice(index, 1)
  }

  const success = (message: string, title = 'SUCCESS'): void => add({ title, message, type: 'success' })
  const error = (message: string, title = 'ERROR'): void => add({ title, message, type: 'error' })
  const info = (message: string, title = 'INFO'): void => add({ title, message, type: 'info' })
  const warning = (message: string, title = 'WARNING'): void => add({ title, message, type: 'warning' })

  return {
    toasts,
    add,
    remove,
    success,
    error,
    info,
    warning,
  }
})
