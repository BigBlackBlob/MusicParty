import { useToastStore, type ToastOptions } from '../stores/toast';

export function useToast() {
    const store = useToastStore();

    // 保持 API 兼容性
    // register 不再需要，因为 store 是全局的
    const register = () => {
        console.warn('useToast: register() is deprecated. ToastNotification uses Pinia store now.');
    };

    return {
        register,
        show: (options: ToastOptions) => store.add(options),
        success: (message: string) => store.success(message),
        error: (message: string) => store.error(message),
        info: (message: string) => store.info(message)
    };
}
