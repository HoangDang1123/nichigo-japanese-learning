package com.nichigo.api.account;

/** Vietnamese transactional emails: plain text plus a minimal HTML alternative, no images, no tracking. */
final class AccountMailTemplates {
    private AccountMailTemplates() {}

    static MailMessage verification(String to, String link) {
        String text = """
                Chào bạn,

                Cảm ơn bạn đã đăng ký NichiGo. Hãy xác nhận địa chỉ email của bạn bằng cách mở liên kết sau (có hiệu lực trong 24 giờ):

                %s

                Nếu bạn không tạo tài khoản NichiGo, bạn có thể bỏ qua email này.
                """.formatted(link);
        String html = "<p>Chào bạn,</p>"
                + "<p>Cảm ơn bạn đã đăng ký NichiGo. Hãy xác nhận địa chỉ email của bạn bằng cách mở liên kết sau "
                + "(có hiệu lực trong 24 giờ):</p>"
                + "<p><a href=\"" + link + "\">Xác nhận email</a></p>"
                + "<p>Nếu nút không mở được, hãy sao chép liên kết này vào trình duyệt: " + link + "</p>"
                + "<p>Nếu bạn không tạo tài khoản NichiGo, bạn có thể bỏ qua email này.</p>";
        return new MailMessage(to, "Xác nhận email tài khoản NichiGo", text, html);
    }

    static MailMessage passwordReset(String to, String link) {
        String text = """
                Chào bạn,

                Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản NichiGo của bạn. Mở liên kết sau để chọn mật khẩu mới (có hiệu lực trong 1 giờ, chỉ dùng được một lần):

                %s

                Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại của bạn vẫn giữ nguyên.
                """.formatted(link);
        String html = "<p>Chào bạn,</p>"
                + "<p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản NichiGo của bạn. "
                + "Mở liên kết sau để chọn mật khẩu mới (có hiệu lực trong 1 giờ, chỉ dùng được một lần):</p>"
                + "<p><a href=\"" + link + "\">Đặt lại mật khẩu</a></p>"
                + "<p>Nếu nút không mở được, hãy sao chép liên kết này vào trình duyệt: " + link + "</p>"
                + "<p>Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại của bạn vẫn giữ nguyên.</p>";
        return new MailMessage(to, "Đặt lại mật khẩu NichiGo", text, html);
    }
}
